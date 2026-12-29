import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, App, Button, Card, Checkbox, Col, Drawer, Empty, Form, Image, Input, InputNumber, Modal, Row, Select, Space, Table, Tabs, Tag, Tree, Typography, Upload,
} from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, PrinterOutlined, UploadOutlined } from '@ant-design/icons';
import { catalogApi, LABELS, toOptions } from '../../api/catalog.js';
import { PACK_ORIENTATION_LABELS, PACK_TYPE_LABELS, STORAGE_CONDITION_LABELS } from '../../api/layout.js';
import { useCan } from '../../auth/usePermission.js';
import { ImportModal, StatusTag, activeOptions, fmtQty, useGroups, useSave, useStatusToggle, useUnits, useWarehouses } from '../../components/catalog.jsx';

export default function ItemsTab() {
  const { can } = useCan();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const groupsOnly = params.get('view') === 'groups';
  const missingPackOnly = params.get('missingPack') === '1';
  const groups = useGroups();
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const queryFilters = missingPackOnly ? { ...filters, status: 'active', page: 1, pageSize: 200 } : filters;
  const items = useQuery({ queryKey: ['items', queryFilters], queryFn: () => catalogApi.items(queryFilters), enabled: !groupsOnly });
  const [editGroup, setEditGroup] = useState(null);
  const [openItemId, setOpenItemId] = useState(Number(params.get('open')) || null);
  const [creating, setCreating] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState([]);

  const hasPack = (r) => !!(r.packType && r.packQty > 0 && r.packLengthCm > 0 && r.packWidthCm > 0 && r.packHeightCm > 0);
  const tableRows = useMemo(() => {
    const raw = items.data?.data ?? [];
    return missingPackOnly ? raw.filter((r) => !hasPack(r)) : raw;
  }, [items.data, missingPackOnly]);

  useEffect(() => {
    const id = Number(params.get('open'));
    if (id) setOpenItemId(id);
  }, [params]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['items'] });
    queryClient.invalidateQueries({ queryKey: ['item-groups'] });
    queryClient.invalidateQueries({ queryKey: ['item'] });
  };
  const toggle = useStatusToggle(refresh);
  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));

  // Cây nhóm
  const treeData = useMemo(() => {
    const rows = groups.data ?? [];
    const build = (parentId) =>
      rows
        .filter((g) => (g.parentId ?? null) === parentId)
        .map((g) => ({
          key: g.id,
          title: (
            <span style={{ color: g.status === 'active' ? undefined : '#999' }}>
              {g.code} – {g.name} <Typography.Text type="secondary">({g.itemCount})</Typography.Text>
            </span>
          ),
          children: build(g.id),
        }));
    return [{ key: 0, title: <strong>Tất cả nhóm</strong>, children: build(null) }];
  }, [groups.data]);
  const selectedGroup = (groups.data ?? []).find((g) => g.id === filters.groupId);

  const columns = [
    { title: 'Mã hàng', dataIndex: 'code', width: 140, render: (v, r) => <a onClick={() => setOpenItemId(r.id)}>{v}</a> },
    { title: 'Tên hàng', dataIndex: 'name', width: 240 },
    { title: 'Loại', dataIndex: 'itemType', width: 130, render: (v) => LABELS.itemType[v] },
    { title: 'Nhóm', dataIndex: 'groupName', width: 150 },
    { title: 'ĐVT', dataIndex: 'baseUnitCode', width: 70 },
    { title: 'Lô', dataIndex: 'lotTracked', width: 60, align: 'center', render: (v) => (v ? <Tag color="purple">Lô</Tag> : '') },
    { title: 'Tồn min / max', key: 'mm', width: 130, render: (_, r) => (r.minStock !== null || r.maxStock !== null ? `${fmtQty(r.minStock)} / ${fmtQty(r.maxStock)}` : '') },
    {
      title: 'Quy cách POG',
      key: 'pack',
      width: 170,
      render: (_, r) =>
        hasPack(r) ? (
          <Tag color="green">Đủ quy cách</Tag>
        ) : (
          <Space size={4}>
            <Tag color="orange">Thiếu quy cách</Tag>
            {can('CAT_ITEM', 'update') && (
              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setOpenItemId(r.id)}>
                Khai báo
              </Button>
            )}
          </Space>
        ),
    },
    { title: 'Trạng thái', dataIndex: 'status', width: 120, render: (s) => <StatusTag status={s} /> },
  ];

  return (
    <Row gutter={16}>
      <Col xs={24} lg={groupsOnly ? 24 : 6}>
        <Card
          title={groupsOnly ? 'Nhóm vật tư, hàng hóa, dịch vụ' : 'Nhóm vật tư'}
          extra={
            <Space size={4}>
              {can('CAT_ITEM', 'create') && <Button size="small" aria-label="Thêm nhóm" icon={<PlusOutlined />} onClick={() => setEditGroup({ parentId: filters.groupId ?? null })} />}
              {can('CAT_ITEM', 'update') && selectedGroup && <Button size="small" aria-label="Sửa nhóm" icon={<EditOutlined />} onClick={() => setEditGroup(selectedGroup)} />}
            </Space>
          }
        >
          <Tree
            key={groups.data?.length ?? 0}
            blockNode
            defaultExpandAll
            treeData={treeData}
            selectedKeys={[filters.groupId ?? 0]}
            onSelect={(keys) => setFilter({ groupId: keys[0] || undefined })}
          />
        </Card>
      </Col>
      {!groupsOnly && <Col xs={24} lg={18}>
        <Card
          title={selectedGroup ? `Vật tư hàng hóa – nhóm ${selectedGroup.name}` : 'Vật tư hàng hóa'}
          extra={
            <Space wrap>
              {can('CAT_ITEM', 'create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>Thêm</Button>}
              {can('CAT_ITEM', 'import') && <Button icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>Nhập từ Excel</Button>}
            </Space>
          }
        >
          {missingPackOnly && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message={`Đang lọc ${tableRows.length} mặt hàng chưa khai báo quy cách đóng gói (POG)`}
              description="Bấm nút Khai báo ở từng dòng, kéo xuống mục Quy cách đóng gói (Loại kiện, SL/kiện, Dài × Rộng × Cao) rồi bấm Lưu."
              action={
                <Button size="small" onClick={() => setParams({})}>
                  Xem tất cả mặt hàng
                </Button>
              }
            />
          )}
          <Space wrap style={{ marginBottom: 12 }}>
            <Input.Search allowClear placeholder="Tìm mã, tên hàng" style={{ width: 240 }} onSearch={(q) => setFilter({ q })} />
            <Select allowClear placeholder="Loại" style={{ width: 170 }} options={toOptions(LABELS.itemType)} onChange={(itemType) => setFilter({ itemType })} />
            <Select allowClear placeholder="Trạng thái" style={{ width: 150 }} options={[{ value: 'active', label: 'Đang dùng' }, { value: 'inactive', label: 'Ngừng theo dõi' }]}
              onChange={(status) => setFilter({ status })} />
          </Space>
          <Table
            rowKey="id"
            size="small"
            loading={items.isLoading}
            columns={columns}
            scroll={{ x: 1220 }}
            dataSource={tableRows}
            pagination={
              missingPackOnly
                ? { pageSize: 20, showTotal: (t) => `${t} mặt hàng thiếu quy cách` }
                : {
                    current: filters.page,
                    pageSize: filters.pageSize,
                    total: items.data?.total ?? 0,
                    showSizeChanger: true,
                    showTotal: (t) => `${t} mặt hàng`,
                    onChange: (page, pageSize) => setFilters((f) => ({ ...f, page, pageSize })),
                  }
            }
          />
        </Card>
      </Col>}
      {editGroup && <GroupModal group={editGroup} groups={groups.data ?? []} onClose={() => setEditGroup(null)} onSaved={refresh} onToggle={(g) => toggle(catalogApi.group, g, `nhóm ${g.code}`)} />}
      {(creating || openItemId) && (
        <ItemDrawer
          itemId={creating ? null : openItemId}
          defaultGroupId={filters.groupId}
          onClose={() => {
            setCreating(false);
            setOpenItemId(null);
            if (params.get('open')) setParams({});
          }}
          onSaved={(it) => {
            refresh();
            if (creating) {
              setCreating(false);
              setOpenItemId(it.id);
            }
          }}
          onToggle={(it) => toggle(catalogApi.item, it, `mặt hàng ${it.code}`)}
        />
      )}
      <ImportModal template="items" title="Nhập vật tư hàng hóa từ Excel" open={importOpen} onClose={() => setImportOpen(false)} onDone={refresh} />
    </Row>
  );
}

function GroupModal({ group, groups, onClose, onSaved, onToggle }) {
  const { can } = useCan();
  const [form] = Form.useForm();
  const isNew = !group.id;
  const [saving, run] = useSave(form, onSaved, onClose);
  return (
    <Modal
      open
      title={isNew ? 'Thêm nhóm vật tư' : `Sửa nhóm ${group.code}`}
      onCancel={onClose}
      footer={
        <Space>
          {!isNew && can('CAT_ITEM', 'cancel') && (
            <Button onClick={() => { onToggle(group); onClose(); }}>{group.status === 'active' ? 'Ngừng theo dõi' : 'Dùng lại'}</Button>
          )}
          <Button onClick={onClose}>Hủy</Button>
          <Button type="primary" loading={saving}
            onClick={() => run((v) => (isNew ? catalogApi.group.create({ ...v, parentId: v.parentId ?? null }) : catalogApi.group.update(group.id, { ...v, parentId: v.parentId ?? null })))}>
            Lưu
          </Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" requiredMark={false} initialValues={group}>
        <Form.Item name="code" label="Mã nhóm" rules={[{ required: true, message: 'Nhập mã nhóm.' }]}><Input placeholder="VD: NVL-PP, TP-HOP" /></Form.Item>
        <Form.Item name="name" label="Tên nhóm" rules={[{ required: true, message: 'Nhập tên nhóm.' }]}><Input placeholder="VD: Hạt nhựa nguyên sinh PP" /></Form.Item>
        <Form.Item name="parentId" label="Nhóm cha">
          <Select allowClear placeholder="Để trống nếu là nhóm gốc" options={activeOptions(groups.filter((g) => g.id !== group.id))} optionFilterProp="label" showSearch />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ItemDrawer({ itemId, defaultGroupId, onClose, onSaved, onToggle }) {
  const { can } = useCan();
  const item = useQuery({ queryKey: ['item', itemId], queryFn: () => catalogApi.getItem(itemId), enabled: !!itemId });
  const isNew = !itemId;
  const data = item.data;
  const title = isNew ? 'Thêm vật tư hàng hóa' : data ? `${data.code} – ${data.name}` : 'Đang tải...';
  return (
    <Drawer open width={760} title={title} onClose={onClose} destroyOnClose
      extra={!isNew && data && can('CAT_ITEM', 'cancel') && <Button onClick={() => onToggle(data)}>{data.status === 'active' ? 'Ngừng theo dõi' : 'Dùng lại'}</Button>}>
      {isNew ? (
        <ItemGeneralForm item={{ groupId: defaultGroupId ?? null }} onSaved={onSaved} />
      ) : !data ? null : (
        <Tabs
          items={[
            { key: 'general', label: 'Thông tin chung', children: <ItemGeneralForm item={data} onSaved={onSaved} /> },
            { key: 'units', label: `Đơn vị quy đổi (${data.units.length})`, children: <ItemUnitsEditor item={data} onSaved={onSaved} /> },
            { key: 'bins', label: `Vị trí cố định (${data.bins.length})`, children: <ItemBinsEditor item={data} onSaved={onSaved} /> },
            { key: 'boms', label: 'Định mức', children: <ItemBoms item={data} /> },
            { key: 'image', label: 'Ảnh', children: <ItemImage item={data} onSaved={onSaved} /> },
          ]}
        />
      )}
    </Drawer>
  );
}

function ItemGeneralForm({ item, onSaved }) {
  const { can } = useCan();
  const [form] = Form.useForm();
  const isNew = !item.id;
  const units = useUnits();
  const groups = useGroups();
  const warehouses = useWarehouses();
  const [saving, run] = useSave(form, onSaved);
  const editable = isNew ? can('CAT_ITEM', 'create') : can('CAT_ITEM', 'update');
  const locked = item.hasTransactions;

  return (
    <Form form={form} layout="vertical" requiredMark={false} disabled={!editable}
      initialValues={{ itemType: 'raw', lotTracked: false, costingByWarehouse: true, spec: '', color: '', ...item }}>
      <Row gutter={12}>
        <Col span={8}><Form.Item name="code" label="Mã hàng" rules={[{ required: true, message: 'Nhập mã hàng.' }]}><Input placeholder="VD: PP-T3034" /></Form.Item></Col>
        <Col span={16}><Form.Item name="name" label="Tên hàng" rules={[{ required: true, message: 'Nhập tên hàng.' }]}><Input placeholder="VD: Hạt nhựa PP nguyên sinh T3034" /></Form.Item></Col>
      </Row>
      <Row gutter={12}>
        <Col span={8}><Form.Item name="itemType" label="Loại"><Select placeholder="Chọn loại vật tư" options={toOptions(LABELS.itemType)} /></Form.Item></Col>
        <Col span={8}><Form.Item name="groupId" label="Nhóm"><Select allowClear showSearch optionFilterProp="label" placeholder="Chọn nhóm vật tư" options={activeOptions(groups.data)} /></Form.Item></Col>
        <Col span={8}>
          <Form.Item name="baseUnitId" label="Đơn vị tính chính" rules={[{ required: true, message: 'Chọn đơn vị.' }]}
            extra={locked ? 'Đã có phát sinh, không đổi được đơn vị tính chính.' : undefined}>
            <Select showSearch optionFilterProp="label" placeholder="Chọn ĐVT cơ bản" disabled={locked} options={activeOptions(units.data)} />
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={12}>
        <Col span={8}><Form.Item name="defaultWarehouseId" label="Kho mặc định"><Select allowClear placeholder="Chọn kho lưu mặc định" options={activeOptions(warehouses.data)} /></Form.Item></Col>
        <Col span={8}><Form.Item name="minStock" label="Tồn tối thiểu"><InputNumber min={0} style={{ width: '100%' }} placeholder="VD: 500" /></Form.Item></Col>
        <Col span={8}><Form.Item name="maxStock" label="Tồn tối đa"><InputNumber min={0} style={{ width: '100%' }} placeholder="VD: 5000" /></Form.Item></Col>
      </Row>
      <Row gutter={12}>
        <Col span={8}>
          <Form.Item name="plannedCost" label="Giá kế hoạch (đ)" extra="Dùng làm giá nhập thành phẩm, phế liệu từ sản xuất.">
            <InputNumber min={0} style={{ width: '100%' }} placeholder="VD: 32.000" formatter={(v) => (v ? Number(v).toLocaleString('vi-VN') : v)} parser={(v) => v.replace(/\./g, '')} />
          </Form.Item>
        </Col>
        <Col span={8}><Form.Item name="spec" label="Quy cách"><Input placeholder="VD: Bao 25 kg / 500ml" /></Form.Item></Col>
        <Col span={8}><Form.Item name="color" label="Màu"><Input placeholder="VD: Trắng trong, Xanh dương" /></Form.Item></Col>
      </Row>
      <Row gutter={12}>
        <Col span={12}>
          <Form.Item name="storageConditions" label="Yêu cầu bảo quản (Phần E)">
            <Select mode="multiple" allowClear options={toOptions(STORAGE_CONDITION_LABELS)} placeholder="Chọn các điều kiện bảo quản bắt buộc" />
          </Form.Item>
        </Col>
        <Col span={6}>
          <Form.Item name="maxTemp" label="Nhiệt độ tối đa (°C)">
            <InputNumber style={{ width: '100%' }} placeholder="Để trống nếu không yêu cầu" />
          </Form.Item>
        </Col>
        <Col span={6}>
          <Form.Item name="maxHumidity" label="Độ ẩm tối đa (%)">
            <InputNumber min={0} max={100} style={{ width: '100%' }} placeholder="Để trống nếu không yêu cầu" />
          </Form.Item>
        </Col>
      </Row>
      <Card size="small" title="Quy cách đóng gói chính (Phần G1 – bắt buộc để gán POG)" style={{ marginBottom: 12, background: '#fafafa' }}>
        <Row gutter={12}>
          <Col span={6}>
            <Form.Item name="packType" label="Dạng kiện">
              <Select allowClear options={toOptions(PACK_TYPE_LABELS)} placeholder="Bao / Thùng..." />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="packQty" label="SL mỗi kiện (ĐVT chính)">
              <InputNumber min={0.001} style={{ width: '100%' }} placeholder="VD: 25" />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="packWeightKg" label="Trọng lượng kiện (kg)">
              <InputNumber min={0.01} style={{ width: '100%' }} placeholder="VD: 25" />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="packOrientation" label="Hướng đặt">
              <Select allowClear options={toOptions(PACK_ORIENTATION_LABELS)} placeholder="Nằm / Đứng" />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={6}>
            <Form.Item name="packLengthCm" label="Dài kiện (cm)">
              <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder="VD: 60" />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="packWidthCm" label="Rộng kiện (cm)">
              <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder="VD: 40" />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="packHeightCm" label="Cao kiện (cm)">
              <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder="VD: 20" />
            </Form.Item>
          </Col>
          <Col span={6}>
            <Form.Item name="packMaxStack" label="Số lớp xếp chồng tối đa">
              <InputNumber min={1} max={100} precision={0} style={{ width: '100%' }} placeholder="VD: 5" />
            </Form.Item>
          </Col>
        </Row>
      </Card>
      <Space size="large">
        <Form.Item name="lotTracked" valuePropName="checked"><Checkbox title="Chọn quản lý theo lô / hạn sử dụng" disabled={locked}>Quản lý theo lô / hạn sử dụng</Checkbox></Form.Item>
        <Form.Item name="incomingQuality" valuePropName="checked">
          <Checkbox title="Chọn kiểm tra chất lượng khi nhập mua (yêu cầu quản lý theo lô)">Kiểm tra chất lượng khi nhập mua (yêu cầu quản lý theo lô)</Checkbox>
        </Form.Item>
        <Form.Item name="costingByWarehouse" valuePropName="checked"><Checkbox title="Chọn tính giá theo kho">Tính giá theo kho</Checkbox></Form.Item>
      </Space>
      {editable && (
        <div>
          <Button type="primary" loading={saving}
            onClick={() => run((v) => {
              const body = { ...v, groupId: v.groupId ?? null, defaultWarehouseId: v.defaultWarehouseId ?? null, minStock: v.minStock ?? null, maxStock: v.maxStock ?? null, plannedCost: v.plannedCost ?? null };
              return isNew ? catalogApi.item.create(body) : catalogApi.item.update(item.id, body);
            })}>
            {isNew ? 'Thêm vật tư' : 'Lưu thông tin'}
          </Button>
        </div>
      )}
      {!isNew && <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>Mã mặt hàng: {item.code}</Typography.Paragraph>}
    </Form>
  );
}

function ItemUnitsEditor({ item, onSaved }) {
  const { can } = useCan();
  const { message } = App.useApp();
  const units = useUnits();
  const [rows, setRows] = useState(item.units.map((u) => ({ unitId: u.unitId, ratio: u.ratio })));
  const [saving, setSaving] = useState(false);
  const editable = can('CAT_ITEM', 'update');
  const options = activeOptions(units.data).filter((o) => o.value !== item.baseUnitId);
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const save = async () => {
    setSaving(true);
    try {
      await catalogApi.setItemUnits(item.id, rows.filter((r) => r.unitId && r.ratio));
      message.success('Đã lưu đơn vị quy đổi.');
      onSaved?.(item);
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Typography.Paragraph>Đơn vị chính: <strong>{item.baseUnitCode}</strong>. Tồn kho luôn tính theo đơn vị chính (BR02).</Typography.Paragraph>
      <Table size="small" rowKey={(_, i) => i} pagination={false} dataSource={rows}
        columns={[
          { title: 'Đơn vị phụ', key: 'u', render: (_, r, i) => <Select placeholder="Chọn đơn vị phụ" style={{ width: 200 }} disabled={!editable} value={r.unitId} options={options} onChange={(v) => set(i, { unitId: v })} /> },
          { title: `1 đơn vị phụ = ? ${item.baseUnitCode}`, key: 'r', render: (_, r, i) => <InputNumber placeholder="Nhập hệ số quy đổi" min={0} disabled={!editable} value={r.ratio} onChange={(v) => set(i, { ratio: v })} /> },
          { title: '', key: 'd', width: 50, render: (_, r, i) => editable && <Button size="small" icon={<DeleteOutlined />} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} /> },
        ]} />
      {editable && (
        <Space style={{ marginTop: 12 }}>
          <Button icon={<PlusOutlined />} onClick={() => setRows((r) => [...r, { unitId: undefined, ratio: undefined }])}>Thêm đơn vị</Button>
          <Button type="primary" loading={saving} onClick={save}>Lưu</Button>
        </Space>
      )}
    </>
  );
}

function ItemBinsEditor({ item, onSaved }) {
  const { can } = useCan();
  const { message } = App.useApp();
  const bins = useQuery({ queryKey: ['bins', 'active'], queryFn: () => catalogApi.bins({ status: 'active' }) });
  const [rows, setRows] = useState(
    item.bins.map((b) => ({ binId: b.binId, priority: b.priority, maxPacks: b.maxPacks ?? null, minPacks: b.minPacks ?? null })),
  );
  const [saving, setSaving] = useState(false);
  const editable = can('CAT_ITEM', 'update');
  const options = (bins.data ?? []).map((b) => ({ value: b.id, label: `${b.warehouseCode} / ${b.zoneCode} / ${b.code}` }));
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const save = async () => {
    setSaving(true);
    try {
      await catalogApi.setItemBins(item.id, rows.filter((r) => r.binId));
      message.success('Đã lưu vị trí cố định (POG).');
      onSaved?.(item);
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Typography.Paragraph type="secondary">
        POG (G2): ô cố định của mặt hàng. Sức chứa tối đa (số kiện) để trống sẽ dùng số gợi ý theo kích thước ô; nhập tay không vượt gợi ý.
      </Typography.Paragraph>
      <Table size="small" rowKey={(_, i) => i} pagination={false} dataSource={rows}
        columns={[
          { title: 'Ô (kho / khu / ô)', key: 'b', render: (_, r, i) => <Select placeholder="Chọn ô (kho / khu / ô)" showSearch optionFilterProp="label" style={{ width: 250 }} disabled={!editable} value={r.binId} options={options} onChange={(v) => set(i, { binId: v })} /> },
          { title: 'Ưu tiên', key: 'p', width: 90, render: (_, r, i) => <InputNumber placeholder="Nhập ưu tiên" min={1} max={99} style={{ width: '100%' }} disabled={!editable} value={r.priority} onChange={(v) => set(i, { priority: v })} /> },
          { title: 'Tối đa (kiện)', key: 'max', width: 110, render: (_, r, i) => <InputNumber min={1} precision={0} style={{ width: '100%' }} disabled={!editable} placeholder="Gợi ý" value={r.maxPacks} onChange={(v) => set(i, { maxPacks: v ?? null })} /> },
          { title: 'Tối thiểu', key: 'min', width: 100, render: (_, r, i) => <InputNumber min={0} precision={0} style={{ width: '100%' }} disabled={!editable} placeholder="0" value={r.minPacks} onChange={(v) => set(i, { minPacks: v ?? null })} /> },
          { title: '', key: 'd', width: 45, render: (_, r, i) => editable && <Button size="small" icon={<DeleteOutlined />} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} /> },
        ]} />
      {editable && (
        <Space style={{ marginTop: 12 }}>
          <Button icon={<PlusOutlined />} onClick={() => setRows((r) => [...r, { binId: undefined, priority: r.length + 1, maxPacks: null, minPacks: null }])}>Thêm ô</Button>
          <Button type="primary" loading={saving} onClick={save}>Lưu</Button>
        </Space>
      )}
    </>
  );
}

function ItemBoms({ item }) {
  const { can } = useCan();
  const boms = useQuery({ queryKey: ['boms', { itemId: item.id }], queryFn: () => catalogApi.boms({ itemId: item.id }), enabled: can('CAT_BOM', 'view') });
  if (!can('CAT_BOM', 'view')) return <Empty description="Bạn chưa có quyền xem định mức." />;
  return (
    <Table size="small" rowKey="id" pagination={false} loading={boms.isLoading} dataSource={boms.data ?? []}
      locale={{ emptyText: 'Mặt hàng chưa có định mức. Thêm ở tab Định mức.' }}
      columns={[
        { title: 'Loại', dataIndex: 'bomType', render: (v) => LABELS.bomType[v] },
        { title: 'Số lượng cơ sở', key: 'q', render: (_, b) => `${fmtQty(b.baseQty)} ${b.baseUnitCode}` },
        { title: 'Số dòng', dataIndex: 'lineCount' },
        { title: 'Hiệu lực', dataIndex: 'isActive', render: (v) => (v ? <Tag color="green">Đang hiệu lực</Tag> : <Tag>Không</Tag>) },
      ]} />
  );
}

function ItemImage({ item, onSaved }) {
  const { can } = useCan();
  const { message } = App.useApp();
  const [version, setVersion] = useState(Date.now());
  const editable = can('CAT_ITEM', 'update');
  const doUpload = async (file) => {
    try {
      await catalogApi.uploadItemImage(item.id, file);
      message.success('Đã cập nhật ảnh.');
      setVersion(Date.now());
      onSaved?.(item);
    } catch (err) {
      message.error(err.message);
    }
    return false;
  };
  return (
    <Space direction="vertical">
      {item.hasImage ? <Image width={260} src={`/api/items/${item.id}/image?v=${version}`} /> : <Empty description="Chưa có ảnh" />}
      {editable && (
        <Space>
          <Upload accept="image/png,image/jpeg,image/webp" showUploadList={false} beforeUpload={doUpload}>
            <Button icon={<UploadOutlined />}>Chọn ảnh (PNG, JPG, WEBP, tối đa 5 MB)</Button>
          </Upload>
          {item.hasImage && (
            <Button danger icon={<DeleteOutlined />}
              onClick={async () => {
                await catalogApi.deleteItemImage(item.id).catch((e) => message.error(e.message));
                onSaved?.(item);
              }}>
              Xóa ảnh
            </Button>
          )}
        </Space>
      )}
    </Space>
  );
}
