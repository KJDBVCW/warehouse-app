import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Col, Collapse, Empty, Form, Input, InputNumber, List, Modal, Row, Select, Space, Table, Tag, Typography } from 'antd';
import { EditOutlined, LockOutlined, PlusOutlined, PrinterOutlined, StopOutlined, UnlockOutlined, UploadOutlined } from '@ant-design/icons';
import { catalogApi, LABELS, toOptions } from '../../api/catalog.js';
import { STORAGE_CONDITION_LABELS } from '../../api/layout.js';
import { adminApi } from '../../api/admin.js';
import { useCan } from '../../auth/usePermission.js';
import { ImportModal, StatusTag, activeOptions, fmtQty, useGroups, useSave, useStatusToggle } from '../../components/catalog.jsx';

const OCCUPANCY = {
  empty: <Tag color="default">Trống</Tag>,
  in_use: <Tag color="blue">Đang dùng</Tag>,
  locked: <Tag color="orange">Khóa</Tag>,
};

export default function WarehousesTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => catalogApi.warehouses() });
  const [selectedId, setSelectedId] = useState(null);
  const whId = selectedId ?? warehouses.data?.[0]?.id;
  const tree = useQuery({ queryKey: ['warehouse-tree', whId], queryFn: () => catalogApi.warehouseTree(whId), enabled: !!whId });
  const [editWh, setEditWh] = useState(null);
  const [editZone, setEditZone] = useState(null);
  const [editBin, setEditBin] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedBins, setSelectedBins] = useState([]);
  const highlightBin = Number(params.get('bin')) || null;

  // Mở từ liên kết ô: chọn đúng kho chứa ô
  useEffect(() => {
    if (!highlightBin) return;
    catalogApi.bins().then((all) => {
      const b = all.find((x) => x.id === highlightBin);
      if (b) setSelectedId(b.warehouseId);
    });
  }, [highlightBin]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['warehouses'] });
    queryClient.invalidateQueries({ queryKey: ['warehouse-tree'] });
  };
  const toggle = useStatusToggle(refresh);

  const binStatus = async (bin, status) => {
    try {
      await catalogApi.bin.setStatus(bin.id, status);
      message.success(status === 'locked' ? 'Đã khóa ô.' : 'Đã mở khóa ô.');
      refresh();
    } catch (err) {
      message.error(err.message);
    }
  };

  const print = async () => {
    try {
      await catalogApi.printLocationLabels('bin', selectedBins);
    } catch (err) {
      message.error(err.message);
    }
  };

  const binColumns = [
    { title: 'Mã ô', dataIndex: 'code', width: 170, render: (v, b) => (b.id === highlightBin ? <Tag color="gold">{v}</Tag> : v) },
    { title: 'Loại', dataIndex: 'binType', width: 90, render: (v) => LABELS.binType[v] },
    { title: 'Sức chứa', key: 'cap', width: 120, render: (_, b) => (b.capacity ? `${fmtQty(b.capacity)} ${b.capacityUnit}` : '') },
    { title: 'Tình trạng', dataIndex: 'occupancy', width: 110, render: (v, b) => (b.status === 'inactive' ? <StatusTag status="inactive" /> : OCCUPANCY[v]) },
    {
      title: 'Trộn',
      key: 'mix',
      width: 160,
      render: (_, b) => (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {b.allowMixedItems ? 'Trộn hàng' : 'Không trộn hàng'} · {b.allowMixedLots ? 'trộn lô' : 'không trộn lô'}
        </Typography.Text>
      ),
    },
    {
      title: '',
      key: 'act',
      width: 150,
      render: (_, b) =>
        can('CAT_WAREHOUSE', 'update') && (
          <Space size={4}>
            <Button size="small" icon={<EditOutlined />} onClick={() => setEditBin(b)} />
            {b.status === 'active' && <Button size="small" icon={<LockOutlined />} title="Khóa ô" onClick={() => binStatus(b, 'locked')} />}
            {b.status === 'locked' && <Button size="small" icon={<UnlockOutlined />} title="Mở khóa" onClick={() => binStatus(b, 'active')} />}
            {can('CAT_WAREHOUSE', 'cancel') && (
              <Button size="small" icon={<StopOutlined />} title={b.status === 'inactive' ? 'Dùng lại' : 'Ngừng theo dõi'} onClick={() => toggle(catalogApi.bin, { ...b, status: b.status === 'inactive' ? 'inactive' : 'active' }, `ô ${b.code}`)} />
            )}
          </Space>
        ),
    },
  ];

  const wh = tree.data;
  return (
    <Row gutter={16}>
      <Col xs={24} lg={7}>
        <Card
          size="small"
          title="Kho"
          extra={can('CAT_WAREHOUSE', 'create') && <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setEditWh({})}>Thêm kho</Button>}
        >
          <List
            loading={warehouses.isLoading}
            dataSource={warehouses.data ?? []}
            locale={{ emptyText: 'Chưa có kho nào' }}
            renderItem={(w) => (
              <List.Item
                onClick={() => {
                  setSelectedId(w.id);
                  setSelectedBins([]);
                  if (params.get('bin')) setParams({});
                }}
                style={{ cursor: 'pointer', paddingInline: 8, borderRadius: 6, background: w.id === whId ? '#e6f4f5' : undefined }}
              >
                <List.Item.Meta
                  title={
                    <Space>
                      <span>{w.code} – {w.name}</span>
                      {w.status !== 'active' && <StatusTag status={w.status} />}
                    </Space>
                  }
                  description={`${LABELS.warehouseType[w.type]} · ${w.zoneCount} khu · ${w.binCount} ô`}
                />
              </List.Item>
            )}
          />
        </Card>
      </Col>
      <Col xs={24} lg={17}>
        {!wh ? (
          <Card>
            <Empty description="Chọn hoặc thêm một kho" />
          </Card>
        ) : (
          <Card
            size="small"
            title={
              <Space>
                <span>{wh.code} – {wh.name}</span>
                <StatusTag status={wh.status} />
              </Space>
            }
          >
            <div style={{ marginBottom: 12 }}>
              <Space wrap>
                {can('CAT_WAREHOUSE', 'update') && <Button size="small" icon={<EditOutlined />} onClick={() => setEditWh(wh)}>Sửa kho</Button>}
                {can('CAT_WAREHOUSE', 'cancel') && (
                  <Button size="small" onClick={() => toggle(catalogApi.warehouse, wh, `kho ${wh.code}`)}>
                    {wh.status === 'active' ? 'Ngừng theo dõi' : 'Dùng lại'}
                  </Button>
                )}
                {can('CAT_WAREHOUSE', 'create') && <Button size="small" icon={<PlusOutlined />} onClick={() => setEditZone({ warehouseId: wh.id })}>Thêm khu</Button>}
                {can('CAT_WAREHOUSE', 'create') && wh.zones.length > 0 && (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => setEditBin({ zoneId: wh.zones[0].id })}>Thêm ô</Button>
                )}
                {can('CAT_WAREHOUSE', 'import') && <Button size="small" icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>Nhập ô từ Excel</Button>}
                {can('CAT_WAREHOUSE', 'print') && (
                  <Button size="small" icon={<PrinterOutlined />} disabled={!selectedBins.length} onClick={print}>
                    In nhãn vị trí ({selectedBins.length})
                  </Button>
                )}
              </Space>
            </div>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
              {LABELS.warehouseType[wh.type]}
              {wh.address ? ` · ${wh.address}` : ''}
              {wh.keeperName ? ` · Thủ kho: ${wh.keeperName}` : ''}
            </Typography.Paragraph>
            {wh.zones.length === 0 ? (
              <Empty description="Kho chưa có khu nào" />
            ) : (
              <Collapse
                defaultActiveKey={wh.zones.map((z) => z.id)}
                items={wh.zones.map((z) => ({
                  key: z.id,
                  label: (
                    <Space>
                      <strong>Khu {z.code}</strong>
                      <span>{z.name}</span>
                      <Tag>{LABELS.zoneType[z.type]}</Tag>
                      {z.status !== 'active' && <StatusTag status={z.status} />}
                      <Typography.Text type="secondary">{z.bins.length} ô</Typography.Text>
                    </Space>
                  ),
                  extra: can('CAT_WAREHOUSE', 'update') && (
                    <Space onClick={(e) => e.stopPropagation()}>
                      <Button size="small" onClick={() => setEditZone(z)}>Sửa khu</Button>
                      {can('CAT_WAREHOUSE', 'create') && <Button size="small" onClick={() => setEditBin({ zoneId: z.id })}>Thêm ô</Button>}
                    </Space>
                  ),
                  children: (
                    <Table
                      size="small"
                      rowKey="id"
                      columns={binColumns}
                      dataSource={z.bins}
                      pagination={z.bins.length > 20 ? { pageSize: 20 } : false}
                      rowSelection={
                        can('CAT_WAREHOUSE', 'print')
                          ? {
                              selectedRowKeys: selectedBins.filter((id) => z.bins.some((b) => b.id === id)),
                              onChange: (keys) =>
                                setSelectedBins((prev) => [...prev.filter((id) => !z.bins.some((b) => b.id === id)), ...keys]),
                            }
                          : undefined
                      }
                    />
                  ),
                }))}
              />
            )}
          </Card>
        )}
      </Col>
      {editWh && <WarehouseModal warehouse={editWh} onClose={() => setEditWh(null)} onSaved={(w) => { refresh(); setSelectedId(w.id); }} />}
      {editZone && <ZoneModal zone={editZone} onClose={() => setEditZone(null)} onSaved={refresh} />}
      {editBin && wh && <BinModal bin={editBin} zones={wh.zones} onClose={() => setEditBin(null)} onSaved={refresh} />}
      <ImportModal template="bins" title="Nhập ô vị trí từ Excel" open={importOpen} onClose={() => setImportOpen(false)} onDone={refresh} />
    </Row>
  );
}

function WarehouseModal({ warehouse, onClose, onSaved }) {
  const [form] = Form.useForm();
  const isNew = !warehouse.id;
  const [saving, run] = useSave(form, onSaved, onClose);
  const users = useQuery({ queryKey: ['users', 'keepers'], queryFn: () => adminApi.listUsers({ pageSize: 200, status: 'active' }), retry: false });
  const whTypeOptions = toOptions(LABELS.warehouseType).filter((o) => o.value !== 'scrap' || warehouse.type === 'scrap');
  return (
    <Modal open title={isNew ? 'Thêm kho' : `Sửa kho ${warehouse.code}`} okText="Lưu" cancelText="Hủy" confirmLoading={saving} onCancel={onClose} width={580}
      onOk={() => run((v) => (isNew ? catalogApi.warehouse.create(v) : catalogApi.warehouse.update(warehouse.id, v)))}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ type: 'raw', address: '', keeperUserId: null, storageConditions: [], ...warehouse }}>
        <Row gutter={12}>
          <Col span={10}><Form.Item name="code" label="Mã kho" rules={[{ required: true, message: 'Nhập mã kho.' }]}><Input placeholder="Nhập mã kho" /></Form.Item></Col>
          <Col span={14}><Form.Item name="type" label="Loại kho"><Select placeholder="Chọn loại kho" options={whTypeOptions} /></Form.Item></Col>
        </Row>
        <Form.Item name="name" label="Tên kho" rules={[{ required: true, message: 'Nhập tên kho.' }]}><Input placeholder="Nhập tên kho" /></Form.Item>
        <Form.Item name="address" label="Địa chỉ"><Input placeholder="Nhập địa chỉ" /></Form.Item>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="lengthCm" label="Chiều dài mặt bằng (cm)"><InputNumber min={1} style={{ width: '100%' }} disabled={!isNew} placeholder="Cập nhật qua Excel sơ đồ" /></Form.Item></Col>
          <Col span={12}><Form.Item name="widthCm" label="Chiều rộng mặt bằng (cm)"><InputNumber min={1} style={{ width: '100%' }} disabled={!isNew} placeholder="Cập nhật qua Excel sơ đồ" /></Form.Item></Col>
        </Row>
        <Form.Item name="storageConditions" label="Điều kiện bảo quản đáp ứng">
          <Select placeholder="Chọn điều kiện bảo quản đáp ứng" mode="multiple" allowClear options={toOptions(STORAGE_CONDITION_LABELS)} />
        </Form.Item>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="designTempMax" label="Nhiệt độ thiết kế tối đa (°C)"><InputNumber placeholder="Nhập nhiệt độ thiết kế tối đa (°C)" style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="designHumidityMax" label="Độ ẩm thiết kế tối đa (%)"><InputNumber placeholder="Nhập độ ẩm thiết kế tối đa (%)" min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
        <Form.Item name="keeperUserId" label="Thủ kho phụ trách" extra={users.isError ? 'Cần quyền xem người dùng để chọn.' : undefined}>
          <Select placeholder="Chọn thủ kho phụ trách" allowClear showSearch optionFilterProp="label" disabled={users.isError}
            options={(users.data?.data ?? []).map((u) => ({ value: u.id, label: `${u.fullName} (${u.username})` }))} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ZoneModal({ zone, onClose, onSaved }) {
  const [form] = Form.useForm();
  const isNew = !zone.id;
  const [saving, run] = useSave(form, onSaved, onClose);
  const groups = useGroups();
  // Phần D1: Loại khu "Cách ly" không cho tạo mới (chỉ hiện nếu đang sửa dữ liệu cũ)
  const zoneTypeOptions = toOptions(LABELS.zoneType).filter((o) => o.value !== 'quarantine' || zone.type === 'quarantine');
  return (
    <Modal open title={isNew ? 'Thêm khu' : `Sửa khu ${zone.code}`} okText="Lưu" cancelText="Hủy" confirmLoading={saving} onCancel={onClose} width={580}
      onOk={() => run((v) => {
        // GĐ6D Phần 1.4: không gửi tọa độ/kích thước từ form (chỉ cập nhật qua tệp Excel sơ đồ kho)
        const { xCm: _x, yCm: _y, lengthCm: _l, widthCm: _w, ...rest } = v;
        const body = { ...rest, warehouseId: zone.warehouseId, itemGroupIds: v.itemGroupIds ?? [] };
        return isNew ? catalogApi.zone.create(body) : catalogApi.zone.update(zone.id, body);
      })}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ type: 'storage', itemGroupIds: [], storageConditions: [], ...zone }}>
        <Row gutter={12}>
          <Col span={10}><Form.Item name="code" label="Mã khu" rules={[{ required: true, message: 'Nhập mã khu.' }]}><Input placeholder="Nhập mã khu" /></Form.Item></Col>
          <Col span={14}><Form.Item name="type" label="Loại khu"><Select placeholder="Chọn loại khu" options={zoneTypeOptions} /></Form.Item></Col>
        </Row>
        <Form.Item name="name" label="Tên khu" rules={[{ required: true, message: 'Nhập tên khu.' }]}><Input placeholder="Nhập tên khu" /></Form.Item>
        {!isNew && (
          <Row gutter={12}>
            <Col span={6}><Form.Item name="xCm" label="X (cm)"><InputNumber disabled style={{ width: '100%' }} placeholder="Excel" /></Form.Item></Col>
            <Col span={6}><Form.Item name="yCm" label="Y (cm)"><InputNumber disabled style={{ width: '100%' }} placeholder="Excel" /></Form.Item></Col>
            <Col span={6}><Form.Item name="lengthCm" label="Dài (cm)"><InputNumber disabled style={{ width: '100%' }} placeholder="Excel" /></Form.Item></Col>
            <Col span={6}><Form.Item name="widthCm" label="Rộng (cm)"><InputNumber disabled style={{ width: '100%' }} placeholder="Excel" /></Form.Item></Col>
          </Row>
        )}
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -8, marginBottom: 10 }}>
          Tọa độ và kích thước khu chỉ thay đổi qua tệp Excel sơ đồ kho.
        </Typography.Paragraph>
        <Form.Item name="storageConditions" label="Điều kiện bảo quản của khu">
          <Select placeholder="Chọn điều kiện bảo quản của khu" mode="multiple" allowClear options={toOptions(STORAGE_CONDITION_LABELS)} />
        </Form.Item>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="designTempMax" label="Nhiệt độ thiết kế tối đa (°C)"><InputNumber placeholder="Nhập nhiệt độ thiết kế tối đa (°C)" style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={12}><Form.Item name="designHumidityMax" label="Độ ẩm thiết kế tối đa (%)"><InputNumber placeholder="Nhập độ ẩm thiết kế tối đa (%)" min={0} max={100} style={{ width: '100%' }} /></Form.Item></Col>
        </Row>
        <Form.Item name="itemGroupIds" label="Nhóm hàng được gán cho khu" extra="Dùng để gợi ý ô khi cất hàng (Putaway bước 3).">
          <Select placeholder="Chọn nhóm hàng được gán cho khu" mode="multiple" allowClear options={activeOptions(groups.data)} optionFilterProp="label" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function BinModal({ bin, zones, onClose, onSaved }) {
  const [form] = Form.useForm();
  const isNew = !bin.id;
  const [saving, run] = useSave(form, onSaved, onClose);
  return (
    <Modal open title={isNew ? 'Thêm ô' : `Sửa ô ${bin.code}`} okText="Lưu" cancelText="Hủy" confirmLoading={saving} onCancel={onClose}
      onOk={() => run((v) => {
        // GĐ6D Phần 1.4: không gửi tọa độ/kích thước ô từ form (chỉ cập nhật qua tệp Excel sơ đồ kho)
        const { rackId: _r, levelNo: _lv, bayNo: _b, xCm: _x, yCm: _y, widthCm: _w, depthCm: _d, heightCm: _h, ...rest } = v;
        const body = { ...rest, capacity: v.capacity ?? null, capacityUnit: v.capacityUnit ?? null };
        return isNew ? catalogApi.bin.create(body) : catalogApi.bin.update(bin.id, body);
      })}>
      <Form form={form} layout="vertical" requiredMark={false}
        initialValues={{ binType: 'pallet', allowMixedItems: false, allowMixedLots: true, capacity: null, capacityUnit: null, ...bin }}>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="zoneId" label="Khu" rules={[{ required: true }]}>
              <Select placeholder="Chọn khu" options={zones.filter((z) => z.status === 'active').map((z) => ({ value: z.id, label: `${z.code} – ${z.name}` }))} />
            </Form.Item>
          </Col>
          <Col span={12}><Form.Item name="code" label="Mã ô" rules={[{ required: true, message: 'Nhập mã ô.' }]}><Input placeholder="VD: K01-A-015" /></Form.Item></Col>
        </Row>
        {!isNew && (bin.rackCode || bin.widthCm || bin.xCm != null) && (
          <>
            <Row gutter={12}>
              <Col span={8}><Form.Item label="Kệ / Tầng–Ngăn"><Input placeholder="Nhập kệ / Tầng–Ngăn" disabled value={bin.rackCode ? `${bin.rackCode} (T${bin.levelNo ?? '—'}–N${bin.bayNo ?? '—'})` : 'Ô sàn'} /></Form.Item></Col>
              <Col span={8}><Form.Item label="Tọa độ X / Y (cm)"><Input placeholder="Nhập tọa độ X / Y (cm)" disabled value={bin.xCm != null ? `${bin.xCm} × ${bin.yCm ?? '—'}` : '—'} /></Form.Item></Col>
              <Col span={8}><Form.Item label="Kích thước R×S×C (cm)"><Input placeholder="Nhập kích thước R×S×C (cm)" disabled value={bin.widthCm ? `${bin.widthCm}×${bin.depthCm ?? '—'}×${bin.heightCm ?? '—'}` : '—'} /></Form.Item></Col>
            </Row>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: -8, marginBottom: 10 }}>
              Tọa độ, kệ và kích thước ô chỉ thay đổi qua tệp Excel sơ đồ kho.
            </Typography.Paragraph>
          </>
        )}
        <Row gutter={12}>
          <Col span={8}><Form.Item name="binType" label="Loại ô"><Select placeholder="Chọn loại ô" options={toOptions(LABELS.binType)} /></Form.Item></Col>
          <Col span={8}><Form.Item name="capacity" label="Sức chứa"><InputNumber placeholder="Nhập sức chứa" min={0} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={8}>
            <Form.Item name="capacityUnit" label="Đơn vị sức chứa">
              <Select placeholder="Chọn đơn vị sức chứa" allowClear options={[{ value: 'pallet', label: 'Pallet' }, { value: 'kg', label: 'kg' }]} />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="allowMixedItems" valuePropName="checked"><Checkbox title="Chọn cho phép để nhiều mặt hàng trong ô">Cho phép để nhiều mặt hàng trong ô</Checkbox></Form.Item>
        <Form.Item name="allowMixedLots" valuePropName="checked"><Checkbox title="Chọn cho phép để nhiều lô trong ô">Cho phép để nhiều lô trong ô</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}

