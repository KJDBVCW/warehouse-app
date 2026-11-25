import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
} from 'antd';
import {
  AlertOutlined,
  CheckCircleOutlined,
  ExperimentOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopOutlined,
  UploadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi } from '../../api/catalog.js';
import { sensorsApi } from '../../api/layout.js';
import { useCan } from '../../auth/usePermission.js';

/** Phần F – Cảm biến nhiệt độ / độ ẩm, phát hiện mất tín hiệu & ghi tay dự phòng (append-only). */
export default function SensorsTab() {
  const { message } = App.useApp();
  const { can } = useCan();
  const qc = useQueryClient();

  const [warehouseId, setWarehouseId] = useState();
  const [createOpen, setCreateOpen] = useState(false);
  const [newKeyInfo, setNewKeyInfo] = useState(null);
  const [simDevice, setSimDevice] = useState(null);
  const [manualOpen, setManualOpen] = useState(null); // { warehouseId, zoneId, adjustsReadingId? }

  const whQ = useQuery({ queryKey: ['warehouses-mine'], queryFn: () => catalogApi.warehouses({ mine: true }) });
  const devicesQ = useQuery({ queryKey: ['sensor-devices', warehouseId], queryFn: () => sensorsApi.devices({ warehouseId }) });
  const alertsQ = useQuery({ queryKey: ['sensor-alerts', warehouseId], queryFn: () => sensorsApi.alerts({ warehouseId }) });
  const readingsQ = useQuery({ queryKey: ['sensor-readings', warehouseId], queryFn: () => sensorsApi.readings({ warehouseId, limit: 200 }) });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['sensor-devices'] });
    qc.invalidateQueries({ queryKey: ['sensor-alerts'] });
    qc.invalidateQueries({ queryKey: ['sensor-readings'] });
    qc.invalidateQueries({ queryKey: ['layout-overview'] });
    qc.invalidateQueries({ queryKey: ['layout-floor'] });
  };

  const onCheckSignals = async () => {
    try {
      const res = await sensorsApi.checkSignals();
      message.info(`Đã kiểm tra tín hiệu: ${res.newlyLost.length} thiết bị mới mất tín hiệu, ${res.newlyEscalated.length} việc ghi tay quá hạn.`);
      refresh();
    } catch (err) {
      message.error(err.message);
    }
  };

  const openTaskCount = (alertsQ.data?.manualTasks ?? []).filter((t) => t.status === 'open').length;

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
        <Space wrap>
          <Select
            allowClear
            placeholder="Lọc theo kho"
            style={{ width: 220 }}
            value={warehouseId}
            onChange={setWarehouseId}
            options={(whQ.data ?? []).map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))}
          />
          <Button icon={<ReloadOutlined />} onClick={refresh}>Làm mới</Button>
          <Button icon={<AlertOutlined />} onClick={onCheckSignals}>Kiểm tra mất tín hiệu ngay</Button>
        </Space>
        <Space>
          <Button onClick={() => setManualOpen({ warehouseId: warehouseId ?? whQ.data?.[0]?.id })}>
            Ghi tay nhiệt độ / độ ẩm
          </Button>
          {can('CAT_WAREHOUSE', 'create') && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              Thêm thiết bị cảm biến
            </Button>
          )}
        </Space>
      </Space>

      <Tabs
        items={[
          {
            key: 'devices',
            label: `Thiết bị cảm biến (${devicesQ.data?.length ?? 0})`,
            children: (
              <Table
                size="small"
                rowKey="id"
                loading={devicesQ.isLoading}
                dataSource={devicesQ.data ?? []}
                columns={[
                  { title: 'Mã TB', dataIndex: 'code', width: 120 },
                  { title: 'Tên thiết bị', dataIndex: 'name' },
                  { title: 'Kho / Khu', key: 'loc', render: (_, r) => `${r.warehouseCode} / ${r.zoneCode}` },
                  { title: 'Chu kỳ / Mất TH', key: 'int', render: (_, r) => `${r.intervalMinutes}p (mất sau ${r.signalTimeoutMinutes}p)` },
                  { title: 'Dải đo vật lý', key: 'rng', render: (_, r) => `${r.tempMin}..${r.tempMax}°C · ${r.humidityMin}..${r.humidityMax}%` },
                  { title: 'Khóa API', dataIndex: 'apiKeyPrefix', render: (v) => <code>{v}…</code> },
                  {
                    title: 'Tín hiệu',
                    key: 'sig',
                    render: (_, r) =>
                      r.status === 'revoked' ? (
                        <Tag color="default">Đã thu hồi</Tag>
                      ) : r.isSignalLost ? (
                        <Tag color="red" icon={<WarningOutlined />}>Mất tín hiệu</Tag>
                      ) : (
                        <Tag color="green" icon={<CheckCircleOutlined />}>Bình thường</Tag>
                      ),
                  },
                  {
                    title: 'Số đo cuối',
                    dataIndex: 'lastReadingAt',
                    render: (v) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm:ss') : 'Chưa có'),
                  },
                  {
                    title: 'Thao tác',
                    key: 'act',
                    render: (_, r) =>
                      can('CAT_WAREHOUSE', 'update') && (
                        <Space size={4}>
                          {r.status === 'active' && (
                            <Button size="small" icon={<ExperimentOutlined />} onClick={() => setSimDevice(r)}>
                              Giả lập đo
                            </Button>
                          )}
                          <Button
                            size="small"
                            icon={<KeyOutlined />}
                            title="Cấp khóa API mới"
                            onClick={async () => {
                              try {
                                const res = await sensorsApi.rotateKey(r.id);
                                setNewKeyInfo(res);
                                refresh();
                              } catch (e) {
                                message.error(e.message);
                              }
                            }}
                          />
                          {r.status !== 'revoked' && (
                            <Button
                              size="small"
                              danger
                              icon={<StopOutlined />}
                              title="Thu hồi khóa API"
                              onClick={async () => {
                                try {
                                  await sensorsApi.revokeDevice(r.id);
                                  message.success(`Đã thu hồi khóa thiết bị ${r.code}.`);
                                  refresh();
                                } catch (e) {
                                  message.error(e.message);
                                }
                              }}
                            />
                          )}
                        </Space>
                      ),
                  },
                ]}
              />
            ),
          },
          {
            key: 'alerts',
            label: (
              <Badge count={openTaskCount} offset={[8, 0]} size="small">
                <span>Cảnh báo & Việc cần ghi tay</span>
              </Badge>
            ),
            children: (
              <Space direction="vertical" size={14} style={{ width: '100%' }}>
                <Card size="small" title="Việc cần ghi tay (chu kỳ 2 giờ khi khu mất tín hiệu)">
                  <Table
                    size="small"
                    rowKey="id"
                    dataSource={alertsQ.data?.manualTasks ?? []}
                    pagination={{ pageSize: 10 }}
                    columns={[
                      { title: 'Kho / Khu', key: 'loc', render: (_, r) => `${r.warehouseCode} / ${r.zoneCode}` },
                      { title: 'Thiết bị', dataIndex: 'deviceCode' },
                      { title: 'Bắt đầu', dataIndex: 'startedAt', render: (v) => dayjs(v).format('DD/MM HH:mm') },
                      { title: 'Hạn ghi (2h)', dataIndex: 'dueAt', render: (v) => dayjs(v).format('DD/MM HH:mm') },
                      {
                        title: 'Trạng thái',
                        key: 'st',
                        render: (_, r) => (
                          <Space size={4}>
                            <Tag color={r.status === 'open' ? 'orange' : r.status === 'completed' ? 'green' : 'default'}>
                              {r.status === 'open' ? 'Cần ghi tay' : r.status === 'completed' ? 'Đã ghi' : 'Đã dừng (CB có lại)'}
                            </Tag>
                            {r.isEscalated && <Tag color="red">Quá hạn – báo Trưởng kho</Tag>}
                          </Space>
                        ),
                      },
                      {
                        title: '',
                        key: 'act',
                        render: (_, r) =>
                          r.status === 'open' && (
                            <Button size="small" type="primary" onClick={() => setManualOpen({ warehouseId: r.warehouseId, zoneId: r.zoneId })}>
                              Ghi tay ngay
                            </Button>
                          ),
                      },
                    ]}
                  />
                </Card>

                <Card size="small" title="Cảnh báo vượt ngưỡng nhiệt độ / độ ẩm thiết kế">
                  <Table
                    size="small"
                    rowKey="id"
                    dataSource={alertsQ.data?.thresholdAlerts ?? []}
                    pagination={{ pageSize: 10 }}
                    columns={[
                      { title: 'Thời điểm', dataIndex: 'measuredAt', render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                      { title: 'Kho / Khu', key: 'loc', render: (_, r) => `${r.warehouseCode} / ${r.zoneCode}` },
                      { title: 'Nguồn', dataIndex: 'source', render: (v) => <Tag color={v === 'manual' ? 'purple' : 'blue'}>{v === 'manual' ? 'Ghi tay' : 'Cảm biến'}</Tag> },
                      { title: 'Nhiệt độ', dataIndex: 'temperature', render: (v, r) => <Tag color={r.isTempAlert ? 'red' : 'default'}>{v}°C</Tag> },
                      { title: 'Độ ẩm', dataIndex: 'humidity', render: (v, r) => <Tag color={r.isHumidityAlert ? 'red' : 'default'}>{v}%</Tag> },
                    ]}
                  />
                </Card>
              </Space>
            ),
          },
          {
            key: 'readings',
            label: `Lịch sử số đo – Chỉ đọc (${readingsQ.data?.length ?? 0})`,
            children: (
              <Table
                size="small"
                rowKey="id"
                loading={readingsQ.isLoading}
                dataSource={readingsQ.data ?? []}
                columns={[
                  { title: 'Thời điểm đo', dataIndex: 'measuredAt', render: (v) => dayjs(v).format('DD/MM/YYYY HH:mm:ss') },
                  { title: 'Kho / Khu', key: 'loc', render: (_, r) => `${r.warehouseCode} / ${r.zoneCode}` },
                  {
                    title: 'Nguồn',
                    key: 'src',
                    render: (_, r) =>
                      r.source === 'manual' ? (
                        <Tag color="purple">Ghi tay ({r.recordedByName})</Tag>
                      ) : (
                        <Tag color="blue">Cảm biến ({r.deviceCode})</Tag>
                      ),
                  },
                  { title: 'Nhiệt độ', dataIndex: 'temperature', render: (v, r) => <Tag color={r.isTempAlert ? 'red' : 'default'}>{v}°C</Tag> },
                  { title: 'Độ ẩm', dataIndex: 'humidity', render: (v, r) => <Tag color={r.isHumidityAlert ? 'red' : 'default'}>{v}%</Tag> },
                  {
                    title: 'Đánh giá',
                    key: 'ev',
                    render: (_, r) =>
                      r.isAnomaly ? (
                        <Tag color="volcano">Nghi lỗi TB: {r.anomalyReason}</Tag>
                      ) : r.adjustsReadingId ? (
                        <Tag color="gold">Điều chỉnh #{r.adjustsReadingId}: {r.adjustReason}</Tag>
                      ) : (
                        <Tag color="green">Hợp lệ</Tag>
                      ),
                  },
                  {
                    title: '',
                    key: 'adj',
                    render: (_, r) =>
                      r.source === 'manual' && (
                        <Button
                          size="small"
                          onClick={() =>
                            setManualOpen({ warehouseId: r.warehouseId, zoneId: r.zoneId, adjustsReadingId: r.id })
                          }
                        >
                          Thêm điều chỉnh
                        </Button>
                      ),
                  },
                ]}
              />
            ),
          },
        ]}
      />

      {/* Modal tạo thiết bị */}
      {createOpen && (
        <CreateDeviceModal
          open={createOpen}
          warehouses={whQ.data ?? []}
          onClose={() => setCreateOpen(false)}
          onCreated={(res) => {
            setCreateOpen(false);
            setNewKeyInfo(res);
            refresh();
          }}
        />
      )}

      {/* Modal hiện khóa API 1 lần duy nhất */}
      <Modal
        open={!!newKeyInfo}
        title={`Khóa API thiết bị ${newKeyInfo?.code ?? ''} (CHỈ HIỆN MỘT LẦN)`}
        onCancel={() => setNewKeyInfo(null)}
        footer={<Button type="primary" onClick={() => setNewKeyInfo(null)}>Tôi đã lưu khóa API</Button>}
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="Hãy sao chép khóa API ngay bây giờ. Hệ thống chỉ lưu dạng băm và sẽ không hiển thị lại khóa này."
        />
        <Typography.Paragraph copyable code style={{ fontSize: 14 }}>
          {newKeyInfo?.apiKey}
        </Typography.Paragraph>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Thiết bị gửi số đo tới <code>POST /api/sensor-readings</code> với header <code>X-Sensor-Key</code>.
        </Typography.Text>
      </Modal>

      {/* Modal giả lập gửi số đo */}
      {simDevice && (
        <SimulateReadingModal
          device={simDevice}
          onClose={() => setSimDevice(null)}
          onDone={() => {
            setSimDevice(null);
            refresh();
          }}
        />
      )}

      {/* Modal ghi tay dự phòng / thêm bản điều chỉnh */}
      {manualOpen && (
        <ManualReadingModal
          initial={manualOpen}
          warehouses={whQ.data ?? []}
          onClose={() => setManualOpen(null)}
          onDone={() => {
            setManualOpen(null);
            refresh();
          }}
        />
      )}
    </Space>
  );
}

function CreateDeviceModal({ open, warehouses, onClose, onCreated }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [whId, setWhId] = useState(warehouses[0]?.id);
  const [saving, setSaving] = useState(false);
  const treeQ = useQuery({ queryKey: ['warehouse-tree', whId], queryFn: () => catalogApi.warehouseTree(whId), enabled: !!whId });

  const onOk = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const res = await sensorsApi.createDevice(vals);
      onCreated(res);
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} title="Thêm thiết bị cảm biến nhiệt độ / độ ẩm" okText="Tạo & cấp khóa API" cancelText="Hủy" confirmLoading={saving} onCancel={onClose} onOk={onOk}>
      <Form
        form={form}
        layout="vertical"
        initialValues={{ warehouseId: whId, intervalMinutes: 5, tempMin: -20, tempMax: 80, humidityMin: 0, humidityMax: 100 }}
      >
        <Row gutter={12}>
          <Col span={10}><Form.Item name="code" label="Mã thiết bị *" rules={[{ required: true }]}><Input placeholder="VD: CB-K1-A" /></Form.Item></Col>
          <Col span={14}><Form.Item name="name" label="Tên thiết bị *" rules={[{ required: true }]}><Input placeholder="Cảm biến khu A" /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="warehouseId" label="Kho *" rules={[{ required: true }]}>
              <Select options={warehouses.map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))} onChange={(v) => { setWhId(v); form.setFieldValue('zoneId', undefined); }} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="zoneId" label="Khu *" rules={[{ required: true }]}>
              <Select options={(treeQ.data?.zones ?? []).filter((z) => z.status === 'active').map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` }))} />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="intervalMinutes" label="Chu kỳ gửi (phút) *" extra="Mất tín hiệu sau min(3 × chu kỳ, 15 phút)." rules={[{ required: true }]}>
          <InputNumber min={1} max={1440} style={{ width: '100%' }} />
        </Form.Item>
        <Row gutter={12}>
          <Col span={6}><Form.Item name="tempMin" label="T min (°C)"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="tempMax" label="T max (°C)"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="humidityMin" label="H min (%)"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={6}><Form.Item name="humidityMax" label="H max (%)"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
      </Form>
    </Modal>
  );
}

function SimulateReadingModal({ device, onClose, onDone }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const onOk = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const res = await sensorsApi.simulate(device.id, {
        measuredAt: new Date().toISOString(),
        temperature: vals.temperature,
        humidity: vals.humidity,
      });
      if (res.isAnomaly) message.warning(`Số đo bất thường – nghi thiết bị lỗi: ${res.anomalyReason}`);
      else if (res.isTempAlert || res.isHumidityAlert) message.warning('Đã ghi số đo – CẢNH BÁO vượt ngưỡng thiết kế khu!');
      else message.success('Đã gửi số đo giả lập thành công.');
      onDone();
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open title={`Giả lập gửi số đo – ${device.code}`} okText="Gửi số đo" cancelText="Hủy" confirmLoading={saving} onCancel={onClose} onOk={onOk}>
      <Form form={form} layout="vertical" initialValues={{ temperature: 28, humidity: 55 }}>
        <Form.Item name="temperature" label="Nhiệt độ (°C) *" rules={[{ required: true }]}>
          <InputNumber style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="humidity" label="Độ ẩm (%) *" rules={[{ required: true }]}>
          <InputNumber style={{ width: '100%' }} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ManualReadingModal({ initial, warehouses, onClose, onDone }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [whId, setWhId] = useState(initial.warehouseId ?? warehouses[0]?.id);
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const treeQ = useQuery({ queryKey: ['warehouse-tree', whId], queryFn: () => catalogApi.warehouseTree(whId), enabled: !!whId });

  const isAdjust = !!initial.adjustsReadingId;

  const onOk = async () => {
    let vals;
    try {
      vals = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      await sensorsApi.recordManual(
        {
          ...vals,
          measuredAt: new Date().toISOString(),
          adjustsReadingId: initial.adjustsReadingId ?? undefined,
        },
        file,
      );
      message.success(isAdjust ? 'Đã thêm bản điều chỉnh số đo ghi tay.' : 'Đã lưu số đo ghi tay.');
      onDone();
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={isAdjust ? `Thêm bản điều chỉnh cho số đo ghi tay #${initial.adjustsReadingId}` : 'Ghi tay nhiệt độ / độ ẩm dự phòng'}
      okText="Lưu số đo (không thể sửa/xóa)"
      cancelText="Hủy"
      confirmLoading={saving}
      onCancel={onClose}
      onOk={onOk}
    >
      <Form form={form} layout="vertical" initialValues={{ warehouseId: whId, zoneId: initial.zoneId }}>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="warehouseId" label="Kho *" rules={[{ required: true }]}>
              <Select disabled={isAdjust} options={warehouses.map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))} onChange={(v) => { setWhId(v); form.setFieldValue('zoneId', undefined); }} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="zoneId" label="Khu *" rules={[{ required: true }]}>
              <Select disabled={isAdjust} options={(treeQ.data?.zones ?? []).filter((z) => z.status === 'active').map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` }))} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="temperature" label="Nhiệt độ (°C) *" rules={[{ required: true }]}><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="humidity" label="Độ ẩm (%) *" rules={[{ required: true }]}><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
        {isAdjust && (
          <Form.Item name="adjustReason" label="Lý do điều chỉnh *" rules={[{ required: true, message: 'Bắt buộc nhập lý do điều chỉnh.' }]}>
            <Input.TextArea rows={2} placeholder="Nêu rõ lý do lập bản điều chỉnh số đo ghi tay" />
          </Form.Item>
        )}
        <Form.Item name="note" label="Ghi chú">
          <Input placeholder="VD: Đọc từ nhiệt ẩm kế treo tường cửa khu A" />
        </Form.Item>
        <Upload maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)}>
          <Button icon={<UploadOutlined />}>Đính kèm ảnh nhiệt kế (tùy chọn)</Button>
        </Upload>
      </Form>
    </Modal>
  );
}
