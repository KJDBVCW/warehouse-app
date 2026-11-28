import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  CheckCircleOutlined,
  FileExcelOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  DAMAGE_STATUS_META,
  HANDOVER_STATUS_META,
  SEVERITY_META,
  SHIFT_LABELS,
  operationsApi,
} from '../../api/operations.js';
import { catalogApi } from '../../api/catalog.js';
import { inventoryApi } from '../../api/inventory.js';
import { useAuth } from '../../auth/AuthContext.jsx';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty, useWarehouses } from '../../components/catalog.jsx';
import InventoryDocModal from './InventoryDocModal.jsx';

const SHIFT_OPTIONS = Object.entries(SHIFT_LABELS).map(([value, label]) => ({ value, label }));

export default function WarehouseControlTab() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const { can } = useCan();
  const qc = useQueryClient();
  const warehousesQ = useWarehouses();

  const [warehouseId, setWarehouseId] = useState(undefined);
  const [exporting, setExporting] = useState(false);

  // Modal ghi nhận nhiệt độ / độ ẩm
  const [envModal, setEnvModal] = useState({
    open: false,
    warehouseId: undefined,
    zoneId: undefined,
    checkDate: dayjs(),
    shift: 'morning',
    temperature: 28,
    humidity: 60,
    note: '',
  });
  // Modal checklist an toàn & PCCC
  const [safetyModal, setSafetyModal] = useState({
    open: false,
    warehouseId: undefined,
    checkDate: dayjs(),
    shift: 'morning',
    aisleClear: true,
    fireSafetyOk: true,
    stackingOk: true,
    housekeepingOk: true,
    findings: '',
    actionPlan: '',
  });
  // Modal báo cáo hàng hư hỏng
  const [damageModal, setDamageModal] = useState({
    open: false,
    warehouseId: undefined,
    binId: undefined,
    itemId: undefined,
    lotId: undefined,
    damagedQty: 1,
    severity: 'major',
    defectType: '',
    note: '',
    quarantineLot: true,
  });
  const [damageLots, setDamageLots] = useState([]);
  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolveNote, setResolveNote] = useState('');
  const [transferModal, setTransferModal] = useState({ open: false, initialValues: null });

  // Modal lập bàn giao ca
  const [handoverModal, setHandoverModal] = useState({
    open: false,
    warehouseId: undefined,
    handoverDate: dayjs(),
    fromShift: 'morning',
    toShift: 'afternoon',
    notes: '',
    instructions: '',
  });
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [confirmNote, setConfirmNote] = useState('');
  const [busy, setBusy] = useState(false);

  const whList = warehousesQ.data ?? [];
  const whOptions = whList.map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }));

  const summaryQ = useQuery({
    queryKey: ['ops-control-summary', warehouseId],
    queryFn: () => operationsApi.controlSummary({ warehouseId }),
  });
  const handoversQ = useQuery({
    queryKey: ['ops-handovers', warehouseId],
    queryFn: () => operationsApi.listHandovers({ warehouseId }),
  });
  const envTreeQ = useQuery({
    queryKey: ['wh-tree-env', envModal.warehouseId],
    queryFn: () => catalogApi.warehouseTree(envModal.warehouseId),
    enabled: envModal.open && !!envModal.warehouseId,
  });
  const dmgBinsQ = useQuery({
    queryKey: ['bins-dmg', damageModal.warehouseId],
    queryFn: () => catalogApi.bins({ warehouseId: damageModal.warehouseId, status: 'active' }),
    enabled: damageModal.open && !!damageModal.warehouseId,
  });
  const itemsQ = useQuery({
    queryKey: ['items-dmg-select'],
    queryFn: () => catalogApi.items({ status: 'active', pageSize: 300 }).then((r) => r.data ?? []),
    enabled: damageModal.open,
  });
  const handoverPreviewQ = useQuery({
    queryKey: ['ops-handover-preview', handoverModal.warehouseId],
    queryFn: () => operationsApi.previewHandover(handoverModal.warehouseId),
    enabled: handoverModal.open && !!handoverModal.warehouseId,
  });

  useEffect(() => {
    if (!damageModal.itemId) {
      setDamageLots([]);
      return;
    }
    inventoryApi.lotsForSelect(damageModal.itemId).then(setDamageLots).catch(() => setDamageLots([]));
  }, [damageModal.itemId]);

  const summary = summaryQ.data;
  const refreshAll = () => {
    summaryQ.refetch();
    handoversQ.refetch();
    qc.invalidateQueries({ queryKey: ['ops-control-summary'] });
  };

  const onSaveEnv = async () => {
    if (!envModal.warehouseId || !envModal.zoneId) return message.warning('Chọn kho và khu cần kiểm tra.');
    setBusy(true);
    try {
      const res = await operationsApi.createEnvCheck({
        warehouseId: envModal.warehouseId,
        zoneId: envModal.zoneId,
        checkDate: envModal.checkDate.format('YYYY-MM-DD'),
        shift: envModal.shift,
        temperature: envModal.temperature,
        humidity: envModal.humidity,
        note: envModal.note,
      });
      if (res.isOutOfRange) message.warning(`Cảnh báo vượt ngưỡng: ${res.alertMessage}`);
      else message.success('Đã ghi nhận kiểm tra điều kiện bảo quản (Đạt chuẩn).');
      setEnvModal((p) => ({ ...p, open: false, note: '' }));
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onSaveSafety = async () => {
    if (!safetyModal.warehouseId) return message.warning('Chọn kho kiểm tra.');
    setBusy(true);
    try {
      await operationsApi.createSafetyCheck({
        warehouseId: safetyModal.warehouseId,
        checkDate: safetyModal.checkDate.format('YYYY-MM-DD'),
        shift: safetyModal.shift,
        aisleClear: safetyModal.aisleClear,
        fireSafetyOk: safetyModal.fireSafetyOk,
        stackingOk: safetyModal.stackingOk,
        housekeepingOk: safetyModal.housekeepingOk,
        findings: safetyModal.findings,
        actionPlan: safetyModal.actionPlan,
      });
      message.success('Đã lưu phiếu kiểm tra an toàn kho & PCCC.');
      setSafetyModal((p) => ({ ...p, open: false, findings: '', actionPlan: '' }));
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onSaveDamage = async () => {
    if (!damageModal.warehouseId || !damageModal.itemId || !damageModal.defectType.trim()) {
      return message.warning('Nhập đầy đủ kho, mặt hàng và mô tả loại lỗi.');
    }
    setBusy(true);
    try {
      const res = await operationsApi.createDamageReport({
        warehouseId: damageModal.warehouseId,
        binId: damageModal.binId ?? null,
        itemId: damageModal.itemId,
        lotId: damageModal.lotId ?? null,
        damagedQty: damageModal.damagedQty,
        severity: damageModal.severity,
        defectType: damageModal.defectType,
        note: damageModal.note,
        quarantineLot: damageModal.quarantineLot,
      });
      message.success(
        `Đã lập phiếu hàng hư hỏng ${res.docNo}${res.lotQuarantined ? ' và tự động chuyển lô sang Cách ly' : ''}.`,
      );
      setDamageModal((p) => ({ ...p, open: false, defectType: '', note: '', binId: undefined, itemId: undefined, lotId: undefined }));
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onResolveDamage = async () => {
    if (!resolveNote.trim()) return message.warning('Nhập phương án xử lý.');
    setBusy(true);
    try {
      await operationsApi.resolveDamageReport(resolveTarget.id, { resolutionNote: resolveNote.trim() });
      message.success(`Đã cập nhật xử lý cho ${resolveTarget.docNo}.`);
      setResolveTarget(null);
      setResolveNote('');
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onSaveHandover = async () => {
    if (!handoverModal.warehouseId) return message.warning('Chọn kho bàn giao.');
    setBusy(true);
    try {
      const res = await operationsApi.createHandover({
        warehouseId: handoverModal.warehouseId,
        handoverDate: handoverModal.handoverDate.format('YYYY-MM-DD'),
        fromShift: handoverModal.fromShift,
        toShift: handoverModal.toShift,
        notes: handoverModal.notes,
        instructions: handoverModal.instructions,
      });
      message.success(`Đã lập phiếu bàn giao ca ${res.docNo}.`);
      setHandoverModal((p) => ({ ...p, open: false, notes: '', instructions: '' }));
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onConfirmHandover = async () => {
    setBusy(true);
    try {
      await operationsApi.confirmHandover(confirmTarget.id, confirmNote);
      message.success(`Đã xác nhận nhận bàn giao ca ${confirmTarget.docNo}.`);
      setConfirmTarget(null);
      setConfirmNote('');
      refreshAll();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onExportControl = async () => {
    setExporting(true);
    try {
      await operationsApi.controlSummaryExcel({ warehouseId });
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  };

  const defaultWhId = warehouseId ?? whList[0]?.id;

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Row gutter={[10, 10]}>
        {[
          { label: 'Cảnh báo nhiệt độ / độ ẩm', value: `${summary?.envAlerts ?? 0} / ${summary?.envTotal ?? 0}`, sub: 'Lượt đo vượt ngưỡng khu', color: (summary?.envAlerts ?? 0) > 0 ? '#cf1322' : '#389e0d', bg: (summary?.envAlerts ?? 0) > 0 ? '#fff2f0' : '#f6ffed' },
          { label: 'Tỷ lệ đạt An toàn & PCCC', value: `${summary?.safetyPassRate ?? 100}%`, sub: `${summary?.safetyPass ?? 0} đạt · ${summary?.safetyFail ?? 0} chưa đạt`, color: (summary?.safetyFail ?? 0) > 0 ? '#d46b08' : '#389e0d', bg: '#f0f5ff' },
          { label: 'Hàng hư hỏng đang chờ xử lý', value: `${summary?.openDamages ?? 0} phiếu`, sub: `Đã xử lý: ${summary?.resolvedDamages ?? 0}`, color: (summary?.openDamages ?? 0) > 0 ? '#cf1322' : '#595959', bg: (summary?.openDamages ?? 0) > 0 ? '#fff2f0' : '#fafafa' },
          { label: 'Bàn giao ca chờ nhận', value: `${(handoversQ.data ?? []).filter((h) => h.status === 'pending').length} phiếu`, sub: `Tổng ${(handoversQ.data ?? []).length} biên bản ca`, color: '#1677ff', bg: '#e6f4ff' },
        ].map((c) => (
          <Col xs={12} md={6} key={c.label}>
            <div style={{ background: c.bg, border: '1px solid #f0f0f0', borderRadius: 10, padding: '10px 14px' }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{c.label}</Typography.Text>
              <div style={{ fontSize: 20, fontWeight: 700, color: c.color }}>{c.value}</div>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>{c.sub}</Typography.Text>
            </div>
          </Col>
        ))}
      </Row>

      <Card
        size="small"
        title={
          <Space>
            <SafetyCertificateOutlined />
            <span>Kiểm soát chất lượng kho, An toàn PCCC & Bàn giao ca</span>
          </Space>
        }
        extra={
          <Space wrap>
            <Select allowClear placeholder="Tất cả kho" style={{ width: 200 }} options={whOptions} value={warehouseId} onChange={setWarehouseId} />
            <Button size="small" icon={<FileExcelOutlined />} loading={exporting} onClick={onExportControl}>
              Xuất Báo cáo kiểm soát kho
            </Button>
            <Button size="small" icon={<ReloadOutlined />} onClick={refreshAll} />
          </Space>
        }
      >
        <Tabs
          items={[
            {
              key: 'env',
              label: `1. Nhiệt độ & Độ ẩm (${summary?.envTotal ?? 0})`,
              children: (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
                      Ghi nhận nhiệt độ & độ ẩm định kỳ theo khu; hệ thống tự đối chiếu ngưỡng thiết kế để cảnh báo vượt chuẩn.
                    </Typography.Text>
                    <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setEnvModal((p) => ({ ...p, open: true, warehouseId: defaultWhId, zoneId: undefined }))}>
                      Ghi đo nhiệt độ / độ ẩm
                    </Button>
                  </div>
                  <Table
                    rowKey="id"
                    size="small"
                    loading={summaryQ.isLoading}
                    dataSource={summary?.envChecks ?? []}
                    columns={[
                      { title: 'Ngày', dataIndex: 'checkDate', width: 105 },
                      { title: 'Ca', dataIndex: 'shift', width: 90, render: (v) => SHIFT_LABELS[v] ?? v },
                      { title: 'Kho / Khu', key: 'loc', width: 170, render: (_, r) => `${r.warehouseCode} · Khu ${r.zoneCode}` },
                      { title: 'Nhiệt độ', dataIndex: 'temperature', width: 105, render: (v, r) => (v != null ? `${v}°C${r.designTempMax != null ? ` (≤${r.designTempMax})` : ''}` : '—') },
                      { title: 'Độ ẩm', dataIndex: 'humidity', width: 105, render: (v, r) => (v != null ? `${v}%${r.designHumidityMax != null ? ` (≤${r.designHumidityMax})` : ''}` : '—') },
                      {
                        title: 'Đánh giá',
                        dataIndex: 'isOutOfRange',
                        width: 120,
                        render: (v) => (v ? <Tag color="red" icon={<WarningOutlined />}>Vượt chuẩn</Tag> : <Tag color="green" icon={<CheckCircleOutlined />}>Đạt chuẩn</Tag>),
                      },
                      { title: 'Cảnh báo / Ghi chú', render: (_, r) => r.alertMessage || r.note || '—' },
                      { title: 'Người kiểm', dataIndex: 'checkedByName', width: 140 },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'safety',
              label: `2. An toàn kho & PCCC (${summary?.safetyTotal ?? 0})`,
              children: (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
                      Rà soát lối đi, bình chữa cháy PCCC, chiều cao xếp chồng và vệ sinh 5S theo ca/ngày.
                    </Typography.Text>
                    <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setSafetyModal((p) => ({ ...p, open: true, warehouseId: defaultWhId }))}>
                      Lập phiếu kiểm tra an toàn
                    </Button>
                  </div>
                  <Table
                    rowKey="id"
                    size="small"
                    loading={summaryQ.isLoading}
                    dataSource={summary?.safetyChecks ?? []}
                    columns={[
                      { title: 'Ngày', dataIndex: 'checkDate', width: 105 },
                      { title: 'Ca', dataIndex: 'shift', width: 85, render: (v) => SHIFT_LABELS[v] ?? v },
                      { title: 'Kho', dataIndex: 'warehouseCode', width: 95 },
                      { title: 'Lối đi', dataIndex: 'aisleClear', width: 80, render: (v) => (v ? <Tag color="green">Đạt</Tag> : <Tag color="red">Chưa</Tag>) },
                      { title: 'PCCC', dataIndex: 'fireSafetyOk', width: 80, render: (v) => (v ? <Tag color="green">Đạt</Tag> : <Tag color="red">Chưa</Tag>) },
                      { title: 'Xếp tải', dataIndex: 'stackingOk', width: 80, render: (v) => (v ? <Tag color="green">Đạt</Tag> : <Tag color="red">Chưa</Tag>) },
                      { title: '5S', dataIndex: 'housekeepingOk', width: 80, render: (v) => (v ? <Tag color="green">Đạt</Tag> : <Tag color="red">Chưa</Tag>) },
                      { title: 'Kết quả', dataIndex: 'overallStatus', width: 100, render: (v) => (v === 'pass' ? <Tag color="green">Đạt</Tag> : <Tag color="red">Không đạt</Tag>) },
                      { title: 'Phát hiện / Khắc phục', render: (_, r) => [r.findings, r.actionPlan].filter(Boolean).join(' → ') || '—' },
                      { title: 'Người kiểm', dataIndex: 'checkedByName', width: 135 },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'damage',
              label: `3. Hàng hư hỏng / Hàng lỗi (${summary?.damageTotal ?? 0})`,
              children: (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
                      Ghi nhận hàng hư hỏng định kỳ, tự động cách ly lô lỗi và mở nhanh chuyển sang Kho xử lý / Kho hủy.
                    </Typography.Text>
                    <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setDamageModal((p) => ({ ...p, open: true, warehouseId: defaultWhId }))}>
                      Báo cáo hàng hư hỏng
                    </Button>
                  </div>
                  <Table
                    rowKey="id"
                    size="small"
                    loading={summaryQ.isLoading}
                    dataSource={summary?.damageReports ?? []}
                    scroll={{ x: 1120 }}
                    columns={[
                      { title: 'Số phiếu', dataIndex: 'docNo', width: 125 },
                      { title: 'Kho / Ô', key: 'loc', width: 150, render: (_, r) => `${r.warehouseCode}${r.binCode ? ` · ${r.binCode}` : ''}` },
                      { title: 'Mặt hàng', key: 'it', width: 200, render: (_, r) => `${r.itemCode} – ${r.itemName}` },
                      { title: 'Lô', key: 'lot', width: 130, render: (_, r) => (r.lotNo ? <Space size={4}><span>{r.lotNo}</span>{r.lotQuarantined && <Tag color="purple">Đã cách ly</Tag>}</Space> : '—') },
                      { title: 'SL hỏng', key: 'q', width: 100, render: (_, r) => `${fmtQty(r.damagedQty)} ${r.unitCode}` },
                      { title: 'Mức độ', dataIndex: 'severity', width: 145, render: (v) => <Tag color={SEVERITY_META[v]?.color}>{SEVERITY_META[v]?.label ?? v}</Tag> },
                      { title: 'Loại lỗi', dataIndex: 'defectType', width: 160 },
                      { title: 'Trạng thái', dataIndex: 'status', width: 115, render: (v) => <Tag color={DAMAGE_STATUS_META[v]?.color}>{DAMAGE_STATUS_META[v]?.label ?? v}</Tag> },
                      {
                        title: 'Thao tác',
                        width: 210,
                        render: (_, r) =>
                          r.status === 'open' ? (
                            <Space size={4}>
                              {can('INV_TRANSFER', 'create') && (
                                <Button
                                  size="small"
                                  icon={<SwapOutlined />}
                                  onClick={() =>
                                    setTransferModal({
                                      open: true,
                                      initialValues: {
                                        warehouseId: r.warehouseId,
                                        reason: 'transfer',
                                        note: `Chuyển hàng lỗi theo phiếu ${r.docNo}: ${r.defectType}`,
                                        lines: [{ itemId: r.itemId, binId: r.binId, lotId: r.lotId, qty: r.damagedQty }],
                                      },
                                    })
                                  }
                                >
                                  Chuyển kho xử lý
                                </Button>
                              )}
                              <Button size="small" type="primary" onClick={() => { setResolveTarget(r); setResolveNote(''); }}>
                                Đã xử lý
                              </Button>
                            </Space>
                          ) : (
                            <Typography.Text type="secondary">{r.resolutionNote || r.cancelReason || '—'}</Typography.Text>
                          ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
            {
              key: 'handovers',
              label: `4. Bàn giao ca kho vận (${(handoversQ.data ?? []).length})`,
              children: (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                    <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
                      Hệ thống tự chụp tồn việc cuối ca (phiếu chờ duyệt, chuyển kho đi đường, bổ sung POG, hàng lỗi, chuyến giao) để bàn giao minh bạch giữa các ca.
                    </Typography.Text>
                    <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setHandoverModal((p) => ({ ...p, open: true, warehouseId: defaultWhId }))}>
                      Lập phiếu bàn giao ca
                    </Button>
                  </div>
                  <Table
                    rowKey="id"
                    size="small"
                    loading={handoversQ.isLoading}
                    dataSource={handoversQ.data ?? []}
                    columns={[
                      { title: 'Số phiếu', dataIndex: 'docNo', width: 125 },
                      { title: 'Ngày', dataIndex: 'handoverDate', width: 100 },
                      { title: 'Kho', dataIndex: 'warehouseCode', width: 90 },
                      { title: 'Ca bàn giao', key: 'sh', width: 155, render: (_, r) => `${SHIFT_LABELS[r.fromShift]} → ${SHIFT_LABELS[r.toShift]}` },
                      { title: 'Người giao → Người nhận', key: 'u', width: 200, render: (_, r) => `${r.fromUserName} → ${r.toUserName || 'Chưa nhận'}` },
                      {
                        title: 'Tồn việc chụp cuối ca',
                        key: 'snap',
                        render: (_, r) => {
                          const sp = r.snapshot || {};
                          return (
                            <Space size={4} wrap>
                              <Tag>Chờ duyệt: {sp.pendingDocsCount ?? 0}</Tag>
                              <Tag>CK đi đường: {sp.inTransitTransfersCount ?? 0}</Tag>
                              <Tag>POG bổ sung: {sp.openReplenishmentsCount ?? 0}</Tag>
                              <Tag color={(sp.openDamagesCount ?? 0) > 0 ? 'red' : 'default'}>Hàng lỗi: {sp.openDamagesCount ?? 0}</Tag>
                              <Tag color={(sp.activeTripsCount ?? 0) > 0 ? 'blue' : 'default'}>Chuyến giao: {sp.activeTripsCount ?? 0}</Tag>
                            </Space>
                          );
                        },
                      },
                      { title: 'Trạng thái', dataIndex: 'status', width: 155, render: (v) => <Tag color={HANDOVER_STATUS_META[v]?.color}>{HANDOVER_STATUS_META[v]?.label ?? v}</Tag> },
                      {
                        title: 'Thao tác',
                        width: 135,
                        render: (_, r) =>
                          r.status === 'pending' && r.fromUserId !== user?.id ? (
                            <Button size="small" type="primary" onClick={() => { setConfirmTarget(r); setConfirmNote(''); }}>
                              Xác nhận nhận ca
                            </Button>
                          ) : (
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.confirmNote || (r.status === 'pending' ? 'Chờ người khác nhận' : '—')}</Typography.Text>
                          ),
                      },
                    ]}
                  />
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {/* Modal 1: Nhiệt độ & Độ ẩm */}
      <Modal open={envModal.open} title="Ghi nhận nhiệt độ & độ ẩm theo khu" onCancel={() => setEnvModal((p) => ({ ...p, open: false }))} onOk={onSaveEnv} confirmLoading={busy} okText="Lưu kết quả">
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Row gutter={10}>
            <Col span={12}>
              <Typography.Text strong>Kho *</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={whOptions} value={envModal.warehouseId} onChange={(v) => setEnvModal((p) => ({ ...p, warehouseId: v, zoneId: undefined }))} />
            </Col>
            <Col span={12}>
              <Typography.Text strong>Khu *</Typography.Text>
              <Select
                style={{ width: '100%', marginTop: 4 }}
                value={envModal.zoneId}
                onChange={(v) => setEnvModal((p) => ({ ...p, zoneId: v }))}
                options={(envTreeQ.data?.zones ?? []).map((z) => ({ value: z.id, label: `Khu ${z.code} – ${z.name}` }))}
              />
            </Col>
          </Row>
          <Row gutter={10}>
            <Col span={12}>
              <Typography.Text strong>Ngày kiểm tra</Typography.Text>
              <DatePicker format="DD/MM/YYYY" style={{ width: '100%', marginTop: 4 }} value={envModal.checkDate} onChange={(d) => setEnvModal((p) => ({ ...p, checkDate: d || dayjs() }))} />
            </Col>
            <Col span={12}>
              <Typography.Text strong>Ca</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={SHIFT_OPTIONS} value={envModal.shift} onChange={(v) => setEnvModal((p) => ({ ...p, shift: v }))} />
            </Col>
          </Row>
          <Row gutter={10}>
            <Col span={12}>
              <Typography.Text strong>Nhiệt độ đo được (°C)</Typography.Text>
              <InputNumber style={{ width: '100%', marginTop: 4 }} value={envModal.temperature} onChange={(v) => setEnvModal((p) => ({ ...p, temperature: v }))} />
            </Col>
            <Col span={12}>
              <Typography.Text strong>Độ ẩm đo được (%)</Typography.Text>
              <InputNumber min={0} max={100} style={{ width: '100%', marginTop: 4 }} value={envModal.humidity} onChange={(v) => setEnvModal((p) => ({ ...p, humidity: v }))} />
            </Col>
          </Row>
          <Input.TextArea rows={2} placeholder="Ghi chú (tùy chọn)" value={envModal.note} onChange={(e) => setEnvModal((p) => ({ ...p, note: e.target.value }))} />
        </Space>
      </Modal>

      {/* Modal 2: An toàn kho & PCCC */}
      <Modal open={safetyModal.open} title="Checklist kiểm tra an toàn kho & PCCC" onCancel={() => setSafetyModal((p) => ({ ...p, open: false }))} onOk={onSaveSafety} confirmLoading={busy} okText="Lưu phiếu kiểm tra">
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Row gutter={10}>
            <Col span={10}>
              <Typography.Text strong>Kho *</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={whOptions} value={safetyModal.warehouseId} onChange={(v) => setSafetyModal((p) => ({ ...p, warehouseId: v }))} />
            </Col>
            <Col span={8}>
              <Typography.Text strong>Ngày</Typography.Text>
              <DatePicker format="DD/MM/YYYY" style={{ width: '100%', marginTop: 4 }} value={safetyModal.checkDate} onChange={(d) => setSafetyModal((p) => ({ ...p, checkDate: d || dayjs() }))} />
            </Col>
            <Col span={6}>
              <Typography.Text strong>Ca</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={SHIFT_OPTIONS} value={safetyModal.shift} onChange={(v) => setSafetyModal((p) => ({ ...p, shift: v }))} />
            </Col>
          </Row>
          <Card size="small" style={{ background: '#fafafa' }}>
            <Space direction="vertical" style={{ width: '100%' }} size={8}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>1. Lối đi xe nâng & cửa thoát hiểm thông thoáng</span><Switch checked={safetyModal.aisleClear} onChange={(v) => setSafetyModal((p) => ({ ...p, aisleClear: v }))} checkedChildren="Đạt" unCheckedChildren="Chưa" /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>2. Bình chữa cháy, họng nước PCCC đầy đủ, còn hạn</span><Switch checked={safetyModal.fireSafetyOk} onChange={(v) => setSafetyModal((p) => ({ ...p, fireSafetyOk: v }))} checkedChildren="Đạt" unCheckedChildren="Chưa" /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>3. Xếp chồng hàng đúng tải trọng & chiều cao an toàn</span><Switch checked={safetyModal.stackingOk} onChange={(v) => setSafetyModal((p) => ({ ...p, stackingOk: v }))} checkedChildren="Đạt" unCheckedChildren="Chưa" /></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>4. Vệ sinh kho 5S, không rò rỉ ẩm mốc / hạt nhựa rơi vãi</span><Switch checked={safetyModal.housekeepingOk} onChange={(v) => setSafetyModal((p) => ({ ...p, housekeepingOk: v }))} checkedChildren="Đạt" unCheckedChildren="Chưa" /></div>
            </Space>
          </Card>
          <Input.TextArea rows={2} placeholder="Mô tả vấn đề phát hiện (bắt buộc nếu có tiêu chí chưa đạt)" value={safetyModal.findings} onChange={(e) => setSafetyModal((p) => ({ ...p, findings: e.target.value }))} />
          <Input.TextArea rows={2} placeholder="Biện pháp khắc phục / đề xuất cải thiện" value={safetyModal.actionPlan} onChange={(e) => setSafetyModal((p) => ({ ...p, actionPlan: e.target.value }))} />
        </Space>
      </Modal>

      {/* Modal 3: Báo cáo hàng hư hỏng */}
      <Modal open={damageModal.open} title="Báo cáo phát hiện hàng hư hỏng / hàng lỗi" onCancel={() => setDamageModal((p) => ({ ...p, open: false }))} onOk={onSaveDamage} confirmLoading={busy} okText="Lưu phiếu báo hỏng" width={580}>
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Row gutter={10}>
            <Col span={12}>
              <Typography.Text strong>Kho *</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={whOptions} value={damageModal.warehouseId} onChange={(v) => setDamageModal((p) => ({ ...p, warehouseId: v, binId: undefined }))} />
            </Col>
            <Col span={12}>
              <Typography.Text strong>Ô vị trí</Typography.Text>
              <Select allowClear showSearch optionFilterProp="label" style={{ width: '100%', marginTop: 4 }} value={damageModal.binId} onChange={(v) => setDamageModal((p) => ({ ...p, binId: v }))} options={(dmgBinsQ.data ?? []).map((b) => ({ value: b.id, label: `${b.code} (Khu ${b.zoneCode})` }))} />
            </Col>
          </Row>
          <Row gutter={10}>
            <Col span={14}>
              <Typography.Text strong>Mặt hàng *</Typography.Text>
              <Select showSearch optionFilterProp="label" style={{ width: '100%', marginTop: 4 }} value={damageModal.itemId} onChange={(v) => setDamageModal((p) => ({ ...p, itemId: v, lotId: undefined }))} options={(itemsQ.data ?? []).map((i) => ({ value: i.id, label: `${i.code} – ${i.name}` }))} />
            </Col>
            <Col span={10}>
              <Typography.Text strong>Lô hàng</Typography.Text>
              <Select allowClear style={{ width: '100%', marginTop: 4 }} value={damageModal.lotId} onChange={(v) => setDamageModal((p) => ({ ...p, lotId: v }))} options={damageLots.map((l) => ({ value: l.id, label: l.lotNo }))} />
            </Col>
          </Row>
          <Row gutter={10}>
            <Col span={10}>
              <Typography.Text strong>Số lượng hư hỏng *</Typography.Text>
              <InputNumber min={0.001} style={{ width: '100%', marginTop: 4 }} value={damageModal.damagedQty} onChange={(v) => setDamageModal((p) => ({ ...p, damagedQty: v || 1 }))} />
            </Col>
            <Col span={14}>
              <Typography.Text strong>Mức độ phân loại</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} value={damageModal.severity} onChange={(v) => setDamageModal((p) => ({ ...p, severity: v }))} options={Object.entries(SEVERITY_META).map(([value, { label }]) => ({ value, label }))} />
            </Col>
          </Row>
          <Input placeholder="Loại lỗi / tình trạng (VD: Rách bao, ẩm vón cục, biến dạng...) *" value={damageModal.defectType} onChange={(e) => setDamageModal((p) => ({ ...p, defectType: e.target.value }))} />
          <Checkbox checked={damageModal.quarantineLot} disabled={!damageModal.lotId} onChange={(e) => setDamageModal((p) => ({ ...p, quarantineLot: e.target.checked }))}>
            Tự động chuyển lô này sang trạng thái <b>Cách ly (quarantine)</b> để chặn xuất nhầm
          </Checkbox>
          <Input.TextArea rows={2} placeholder="Ghi chú thêm" value={damageModal.note} onChange={(e) => setDamageModal((p) => ({ ...p, note: e.target.value }))} />
        </Space>
      </Modal>

      {/* Modal xử lý hàng hư hỏng */}
      <Modal open={!!resolveTarget} title={`Xác nhận đã xử lý ${resolveTarget?.docNo ?? ''}`} onCancel={() => setResolveTarget(null)} onOk={onResolveDamage} confirmLoading={busy} okText="Đánh dấu đã xử lý">
        <Input.TextArea rows={3} placeholder="Mô tả kết quả xử lý (VD: Đã chuyển sang Kho tái chế / Kho hủy, đã dán nhãn tách riêng...)" value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} />
      </Modal>

      {/* Modal 4: Bàn giao ca */}
      <Modal open={handoverModal.open} title="Lập phiếu bàn giao ca kho vận" onCancel={() => setHandoverModal((p) => ({ ...p, open: false }))} onOk={onSaveHandover} confirmLoading={busy} okText="Lưu phiếu bàn giao" width={620}>
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Row gutter={10}>
            <Col span={10}>
              <Typography.Text strong>Kho *</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={whOptions} value={handoverModal.warehouseId} onChange={(v) => setHandoverModal((p) => ({ ...p, warehouseId: v }))} />
            </Col>
            <Col span={6}>
              <Typography.Text strong>Ngày</Typography.Text>
              <DatePicker format="DD/MM/YYYY" style={{ width: '100%', marginTop: 4 }} value={handoverModal.handoverDate} onChange={(d) => setHandoverModal((p) => ({ ...p, handoverDate: d || dayjs() }))} />
            </Col>
            <Col span={4}>
              <Typography.Text strong>Từ ca</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={SHIFT_OPTIONS} value={handoverModal.fromShift} onChange={(v) => setHandoverModal((p) => ({ ...p, fromShift: v }))} />
            </Col>
            <Col span={4}>
              <Typography.Text strong>Sang ca</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={SHIFT_OPTIONS} value={handoverModal.toShift} onChange={(v) => setHandoverModal((p) => ({ ...p, toShift: v }))} />
            </Col>
          </Row>
          {handoverPreviewQ.data && (
            <Alert
              type="info"
              showIcon
              message="Ảnh chụp tự động các đầu việc tồn đọng cuối ca"
              description={
                <Descriptions size="small" column={2} style={{ marginTop: 6 }}>
                  <Descriptions.Item label="Phiếu nháp / chờ duyệt">{handoverPreviewQ.data.pendingDocsCount}</Descriptions.Item>
                  <Descriptions.Item label="CK đang vận chuyển">{handoverPreviewQ.data.inTransitTransfersCount}</Descriptions.Item>
                  <Descriptions.Item label="Việc bổ sung POG">{handoverPreviewQ.data.openReplenishmentsCount}</Descriptions.Item>
                  <Descriptions.Item label="Hàng hư hỏng chờ xử lý">{handoverPreviewQ.data.openDamagesCount}</Descriptions.Item>
                  <Descriptions.Item label="Cảnh báo nhiệt độ/ẩm (48h)">{handoverPreviewQ.data.recentEnvAlertsCount}</Descriptions.Item>
                  <Descriptions.Item label="Chuyến giao đang chạy">{handoverPreviewQ.data.activeTripsCount}</Descriptions.Item>
                </Descriptions>
              }
            />
          )}
          <Input.TextArea rows={2} placeholder="Ghi chú tình hình ca làm việc..." value={handoverModal.notes} onChange={(e) => setHandoverModal((p) => ({ ...p, notes: e.target.value }))} />
          <Input.TextArea rows={2} placeholder="Hướng dẫn chi tiết / việc ưu tiên cho ca kế tiếp..." value={handoverModal.instructions} onChange={(e) => setHandoverModal((p) => ({ ...p, instructions: e.target.value }))} />
        </Space>
      </Modal>

      <Modal open={!!confirmTarget} title={`Xác nhận nhận bàn giao ca ${confirmTarget?.docNo ?? ''}`} onCancel={() => setConfirmTarget(null)} onOk={onConfirmHandover} confirmLoading={busy} okText="Xác nhận nhận ca">
        <Input.TextArea rows={3} placeholder="Ghi chú của người nhận ca (tùy chọn)..." value={confirmNote} onChange={(e) => setConfirmNote(e.target.value)} />
      </Modal>

      {transferModal.open && (
        <InventoryDocModal
          docType="CK"
          docId={null}
          initialValues={transferModal.initialValues}
          open={transferModal.open}
          onClose={() => setTransferModal({ open: false, initialValues: null })}
          onChanged={() => {
            setTransferModal({ open: false, initialValues: null });
            refreshAll();
          }}
        />
      )}
    </Space>
  );
}
