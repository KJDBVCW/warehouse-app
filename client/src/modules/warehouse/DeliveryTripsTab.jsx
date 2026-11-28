import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  CarOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  FileExcelOutlined,
  PlusOutlined,
  ReloadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { TRIP_STATUS_META, operationsApi } from '../../api/operations.js';
import { useWarehouses } from '../../components/catalog.jsx';

export default function DeliveryTripsTab() {
  const { message } = App.useApp();
  const warehousesQ = useWarehouses();

  const [warehouseId, setWarehouseId] = useState(undefined);
  const [statusFilter, setStatusFilter] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [createModal, setCreateModal] = useState({
    open: false,
    warehouseId: undefined,
    plannedDate: dayjs(),
    plannedTime: '08:30',
    carrierName: '',
    driverName: '',
    driverPhone: '',
    vehiclePlate: '',
    inventoryDocIds: [],
    note: '',
  });

  const [statusModal, setStatusModal] = useState({
    open: false,
    trip: null,
    status: 'loading',
    issueNote: '',
    issueResolution: '',
  });
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  const whList = warehousesQ.data ?? [];
  const whOptions = whList.map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }));

  const reportQ = useQuery({
    queryKey: ['ops-delivery-report', warehouseId, statusFilter],
    queryFn: () => operationsApi.deliveryReport({ warehouseId, status: statusFilter }),
  });

  const availableIssuesQ = useQuery({
    queryKey: ['ops-available-issues', createModal.warehouseId],
    queryFn: () => operationsApi.availableIssues(createModal.warehouseId),
    enabled: createModal.open && !!createModal.warehouseId,
  });

  const summary = reportQ.data?.summary ?? {
    totalTrips: 0,
    inProgressCount: 0,
    deliveredCount: 0,
    issueCount: 0,
    totalDocs: 0,
    onTimeRate: 100,
  };

  const onCreateTrip = async () => {
    if (!createModal.warehouseId || !createModal.driverName.trim() || !createModal.inventoryDocIds.length) {
      return message.warning('Chọn kho, nhập tên tài xế và chọn ít nhất 1 phiếu xuất kho đã ghi sổ.');
    }
    setBusy(true);
    try {
      const res = await operationsApi.createDeliveryTrip({
        warehouseId: createModal.warehouseId,
        plannedDate: createModal.plannedDate.format('YYYY-MM-DD'),
        plannedTime: createModal.plannedTime,
        carrierName: createModal.carrierName,
        driverName: createModal.driverName,
        driverPhone: createModal.driverPhone,
        vehiclePlate: createModal.vehiclePlate,
        inventoryDocIds: createModal.inventoryDocIds,
        note: createModal.note,
      });
      message.success(`Đã tạo chuyến giao hàng ${res.docNo} (${res.docs.length} phiếu xuất).`);
      setCreateModal((p) => ({ ...p, open: false, driverName: '', driverPhone: '', vehiclePlate: '', inventoryDocIds: [], note: '' }));
      reportQ.refetch();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onUpdateStatus = async () => {
    setBusy(true);
    try {
      await operationsApi.updateDeliveryTripStatus(statusModal.trip.id, {
        status: statusModal.status,
        issueNote: statusModal.issueNote,
        issueResolution: statusModal.issueResolution,
      });
      message.success(`Đã cập nhật trạng thái chuyến ${statusModal.trip.docNo}.`);
      setStatusModal({ open: false, trip: null, status: 'loading', issueNote: '', issueResolution: '' });
      reportQ.refetch();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onCancelTrip = async () => {
    if (!cancelReason.trim()) return message.warning('Bắt buộc nhập lý do hủy chuyến.');
    setBusy(true);
    try {
      await operationsApi.cancelDeliveryTrip(cancelTarget.id, cancelReason.trim());
      message.success(`Đã hủy chuyến ${cancelTarget.docNo}.`);
      setCancelTarget(null);
      setCancelReason('');
      reportQ.refetch();
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onExport = async () => {
    setExporting(true);
    try {
      await operationsApi.deliveryReportExcel({ warehouseId, status: statusFilter });
    } catch (err) {
      message.error(err.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Row gutter={[10, 10]}>
        {[
          { label: 'Tổng chuyến giao hàng', value: summary.totalTrips, sub: `Gồm ${summary.totalDocs} phiếu xuất kho`, color: '#1677ff', bg: '#f0f5ff' },
          { label: 'Đang chuẩn bị / Đang giao', value: summary.inProgressCount, sub: 'Đang theo dõi tiến độ', color: '#0958d9', bg: '#e6f4ff' },
          { label: 'Đã giao đủ · Đúng hạn', value: `${summary.deliveredCount} (${summary.onTimeRate}%)`, sub: 'Tỷ lệ giao đúng hẹn', color: '#389e0d', bg: '#f6ffed' },
          { label: 'Chuyến có phát sinh', value: summary.issueCount, sub: 'Cần phối hợp xử lý sự cố', color: summary.issueCount > 0 ? '#cf1322' : '#595959', bg: summary.issueCount > 0 ? '#fff2f0' : '#fafafa' },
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
            <CarOutlined />
            <span>Điều phối vận chuyển & Theo dõi giao nhận theo chuyến</span>
          </Space>
        }
        extra={
          <Space wrap>
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setCreateModal((p) => ({ ...p, open: true, warehouseId: warehouseId ?? whList[0]?.id, inventoryDocIds: [] }))}
            >
              Tạo chuyến giao hàng
            </Button>
            <Button size="small" icon={<FileExcelOutlined />} loading={exporting} onClick={onExport}>
              Xuất báo cáo giao nhận
            </Button>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => reportQ.refetch()} />
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Select allowClear placeholder="Tất cả kho" style={{ width: 200 }} options={whOptions} value={warehouseId} onChange={setWarehouseId} />
          <Select
            allowClear
            placeholder="Trạng thái chuyến"
            style={{ width: 180 }}
            value={statusFilter}
            onChange={setStatusFilter}
            options={Object.entries(TRIP_STATUS_META).map(([value, { label }]) => ({ value, label }))}
          />
        </Space>

        <Table
          rowKey="id"
          size="small"
          loading={reportQ.isLoading}
          dataSource={reportQ.data?.trips ?? []}
          scroll={{ x: 1180 }}
          columns={[
            { title: 'Mã chuyến', dataIndex: 'docNo', width: 125 },
            { title: 'Lịch giao', key: 'dt', width: 130, render: (_, r) => `${r.plannedDate}${r.plannedTime ? ` ${r.plannedTime}` : ''}` },
            { title: 'Kho xuất', dataIndex: 'warehouseCode', width: 90 },
            {
              title: 'Xe & Tài xế',
              key: 'drv',
              width: 210,
              render: (_, r) => (
                <div>
                  <b>{r.driverName}</b> {r.driverPhone ? `(${r.driverPhone})` : ''}
                  <div style={{ fontSize: 11.5, color: '#595959' }}>
                    {[r.vehiclePlate, r.carrierName].filter(Boolean).join(' · ') || 'Xe công ty'}
                  </div>
                </div>
              ),
            },
            {
              title: 'Phiếu xuất kho đi kèm',
              key: 'docs',
              width: 230,
              render: (_, r) => (
                <Space size={4} wrap>
                  {r.docs.map((d) => (
                    <Tag key={d.id} color="geekblue" style={{ margin: 0 }}>
                      {d.docNo}
                    </Tag>
                  ))}
                </Space>
              ),
            },
            {
              title: 'Trạng thái',
              dataIndex: 'status',
              width: 130,
              render: (v) => <Tag color={TRIP_STATUS_META[v]?.color}>{TRIP_STATUS_META[v]?.label ?? v}</Tag>,
            },
            {
              title: 'Phát sinh / Ghi chú',
              render: (_, r) =>
                r.issueNote ? (
                  <Typography.Text type="danger">
                    <WarningOutlined /> {r.issueNote}
                    {r.issueResolution ? ` → ${r.issueResolution}` : ''}
                  </Typography.Text>
                ) : (
                  r.note || r.cancelReason || '—'
                ),
            },
            {
              title: 'Thao tác',
              width: 185,
              render: (_, r) =>
                r.status !== 'cancelled' && r.status !== 'delivered' ? (
                  <Space size={4}>
                    <Button
                      size="small"
                      type="primary"
                      icon={<CheckCircleOutlined />}
                      onClick={() =>
                        setStatusModal({
                          open: true,
                          trip: r,
                          status: r.status === 'planned' ? 'loading' : r.status === 'loading' ? 'in_transit' : 'delivered',
                          issueNote: r.issueNote || '',
                          issueResolution: r.issueResolution || '',
                        })
                      }
                    >
                      Cập nhật tiến độ
                    </Button>
                    <Button size="small" danger icon={<CloseCircleOutlined />} onClick={() => { setCancelTarget(r); setCancelReason(''); }} />
                  </Space>
                ) : null,
            },
          ]}
        />
      </Card>

      {/* Modal tạo chuyến giao hàng */}
      <Modal
        open={createModal.open}
        title="Tạo chuyến giao hàng (gom phiếu xuất kho đã ghi sổ)"
        onCancel={() => setCreateModal((p) => ({ ...p, open: false }))}
        onOk={onCreateTrip}
        confirmLoading={busy}
        okText="Tạo chuyến giao"
        width={620}
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Row gutter={10}>
            <Col span={10}>
              <Typography.Text strong>Kho xuất *</Typography.Text>
              <Select style={{ width: '100%', marginTop: 4 }} options={whOptions} value={createModal.warehouseId} onChange={(v) => setCreateModal((p) => ({ ...p, warehouseId: v, inventoryDocIds: [] }))} />
            </Col>
            <Col span={8}>
              <Typography.Text strong>Ngày giao *</Typography.Text>
              <DatePicker format="DD/MM/YYYY" style={{ width: '100%', marginTop: 4 }} value={createModal.plannedDate} onChange={(d) => setCreateModal((p) => ({ ...p, plannedDate: d || dayjs() }))} />
            </Col>
            <Col span={6}>
              <Typography.Text strong>Giờ hẹn</Typography.Text>
              <Input style={{ marginTop: 4 }} value={createModal.plannedTime} onChange={(e) => setCreateModal((p) => ({ ...p, plannedTime: e.target.value }))} placeholder="08:30" />
            </Col>
          </Row>
          <Row gutter={10}>
            <Col span={12}>
              <Typography.Text strong>Tài xế / Người giao *</Typography.Text>
              <Input style={{ marginTop: 4 }} value={createModal.driverName} onChange={(e) => setCreateModal((p) => ({ ...p, driverName: e.target.value }))} />
            </Col>
            <Col span={12}>
              <Typography.Text strong>SĐT tài xế</Typography.Text>
              <Input style={{ marginTop: 4 }} value={createModal.driverPhone} onChange={(e) => setCreateModal((p) => ({ ...p, driverPhone: e.target.value }))} />
            </Col>
          </Row>
          <Row gutter={10}>
            <Col span={12}>
              <Typography.Text strong>Biển số xe</Typography.Text>
              <Input style={{ marginTop: 4 }} value={createModal.vehiclePlate} onChange={(e) => setCreateModal((p) => ({ ...p, vehiclePlate: e.target.value }))} placeholder="51C-123.45" />
            </Col>
            <Col span={12}>
              <Typography.Text strong>Đơn vị vận chuyển</Typography.Text>
              <Input style={{ marginTop: 4 }} value={createModal.carrierName} onChange={(e) => setCreateModal((p) => ({ ...p, carrierName: e.target.value }))} placeholder="Xe nội bộ / Chành xe..." />
            </Col>
          </Row>
          <div>
            <Typography.Text strong>Chọn các phiếu xuất kho đã ghi sổ *</Typography.Text>
            <Select
              mode="multiple"
              loading={availableIssuesQ.isLoading}
              style={{ width: '100%', marginTop: 4 }}
              placeholder="Chọn 1 hoặc nhiều phiếu XK chưa xếp chuyến..."
              value={createModal.inventoryDocIds}
              onChange={(v) => setCreateModal((p) => ({ ...p, inventoryDocIds: v }))}
              options={(availableIssuesQ.data ?? []).map((d) => ({
                value: d.id,
                label: `${d.docNo} (${d.postingDate}${d.customerName ? ` · ${d.customerName}` : ''} · ${d.lineCount} dòng)`,
              }))}
            />
          </div>
          <Input.TextArea rows={2} placeholder="Ghi chú bốc xếp / giao nhận" value={createModal.note} onChange={(e) => setCreateModal((p) => ({ ...p, note: e.target.value }))} />
        </Space>
      </Modal>

      {/* Modal cập nhật tiến độ & phát sinh giao hàng */}
      <Modal
        open={statusModal.open}
        title={`Cập nhật tiến độ chuyến ${statusModal.trip?.docNo ?? ''}`}
        onCancel={() => setStatusModal((p) => ({ ...p, open: false }))}
        onOk={onUpdateStatus}
        confirmLoading={busy}
        okText="Lưu tiến độ"
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <div>
            <Typography.Text strong>Trạng thái giao nhận</Typography.Text>
            <Select
              style={{ width: '100%', marginTop: 4 }}
              value={statusModal.status}
              onChange={(v) => setStatusModal((p) => ({ ...p, status: v }))}
              options={[
                { value: 'planned', label: 'Lên lịch giao' },
                { value: 'loading', label: 'Đang bốc xếp hàng' },
                { value: 'in_transit', label: 'Đang giao hàng' },
                { value: 'delivered', label: 'Đã giao đủ cho khách' },
                { value: 'issue', label: 'Có phát sinh khi giao' },
              ]}
            />
          </div>
          <Input.TextArea
            rows={2}
            placeholder="Mô tả phát sinh (bắt buộc nếu chọn Có phát sinh: thiếu hàng, vỡ bao, khách hẹn lại...)"
            value={statusModal.issueNote}
            onChange={(e) => setStatusModal((p) => ({ ...p, issueNote: e.target.value }))}
          />
          <Input.TextArea
            rows={2}
            placeholder="Hướng xử lý sự cố (tùy chọn)"
            value={statusModal.issueResolution}
            onChange={(e) => setStatusModal((p) => ({ ...p, issueResolution: e.target.value }))}
          />
        </Space>
      </Modal>

      <Modal open={!!cancelTarget} title={`Hủy chuyến giao hàng ${cancelTarget?.docNo ?? ''}`} onCancel={() => setCancelTarget(null)} onOk={onCancelTrip} confirmLoading={busy} okText="Xác nhận hủy" okButtonProps={{ danger: true }}>
        <Input.TextArea rows={3} placeholder="Nhập lý do hủy chuyến (bắt buộc)..." value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
      </Modal>
    </Space>
  );
}
