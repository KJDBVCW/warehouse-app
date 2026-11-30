import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Col, DatePicker, Form, Input, InputNumber, Modal, Row, Select, Space, Table, Tag } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { catalogApi, LABELS, toOptions } from '../../api/catalog.js';
import { toFormErrors } from '../../api/client.js';
import { useCan } from '../../auth/usePermission.js';
import { fmtQty, useUnits } from '../../components/catalog.jsx';

export default function BomsTab() {
  const { can } = useCan();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({});
  const boms = useQuery({ queryKey: ['boms', filters], queryFn: () => catalogApi.boms(filters) });
  const [editing, setEditing] = useState(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['boms'] });

  return (
    <Card title="Định mức nguyên vật liệu và thành phần bộ"
      extra={can('CAT_BOM', 'create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>Thêm định mức</Button>}>
      <Space wrap style={{ marginBottom: 12 }}>
        <Input.Search allowClear placeholder="Tìm mã, tên thành phẩm" style={{ width: 260 }} onSearch={(q) => setFilters((f) => ({ ...f, q }))} />
        <Select allowClear placeholder="Loại" style={{ width: 150 }} options={toOptions(LABELS.bomType)} onChange={(bomType) => setFilters((f) => ({ ...f, bomType }))} />
        <Select allowClear placeholder="Hiệu lực" style={{ width: 160 }} options={[{ value: 'true', label: 'Đang hiệu lực' }, { value: 'false', label: 'Không hiệu lực' }]}
          onChange={(active) => setFilters((f) => ({ ...f, active }))} />
      </Space>
      <Table rowKey="id" size="small" loading={boms.isLoading} dataSource={boms.data ?? []} pagination={{ pageSize: 20 }}
        columns={[
          { title: 'Thành phẩm', key: 'i', render: (_, b) => `${b.itemCode} – ${b.itemName}` },
          { title: 'Loại', dataIndex: 'bomType', width: 110, render: (v) => LABELS.bomType[v] },
          { title: 'Số lượng cơ sở', key: 'q', width: 150, render: (_, b) => `${fmtQty(b.baseQty)} ${b.baseUnitCode}` },
          { title: 'Số dòng', dataIndex: 'lineCount', width: 90 },
          { title: 'Hiệu lực', key: 'h', width: 220, render: (_, b) => (
            <Space>
              {b.isActive ? <Tag color="green">Đang hiệu lực</Tag> : <Tag>Không</Tag>}
              {(b.validFrom || b.validTo) && <span>{b.validFrom ? dayjs(b.validFrom).format('DD/MM/YY') : '…'} – {b.validTo ? dayjs(b.validTo).format('DD/MM/YY') : '…'}</span>}
            </Space>
          ) },
          { title: '', key: 'a', width: 90, render: (_, b) => can('CAT_BOM', 'update') && <Button size="small" icon={<EditOutlined />} onClick={() => setEditing(b)}>Sửa</Button> },
        ]} />
      {editing && <BomModal bomId={editing.id} onClose={() => setEditing(null)} onSaved={refresh} />}
    </Card>
  );
}

/** Ô chọn vật tư có tìm kiếm phía server. */
function ItemSelect({ value, onChange, initialLabel, style }) {
  const [q, setQ] = useState('');
  const items = useQuery({ queryKey: ['items', 'select', q], queryFn: () => catalogApi.items({ q, status: 'active', pageSize: 30 }) });
  const options = (items.data?.data ?? []).map((i) => ({ value: i.id, label: `${i.code} – ${i.name}`, item: i }));
  if (value && initialLabel && !options.some((o) => o.value === value)) options.unshift({ value, label: initialLabel });
  return (
    <Select showSearch filterOption={false} onSearch={setQ} value={value} style={style} placeholder="Gõ mã hoặc tên"
      options={options} onChange={(v, opt) => onChange(v, opt?.item)} notFoundContent={items.isLoading ? 'Đang tìm...' : 'Không có'} />
  );
}

function BomModal({ bomId, onClose, onSaved }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const units = useUnits();
  const isNew = !bomId;
  const bom = useQuery({ queryKey: ['bom', bomId], queryFn: () => catalogApi.getBom(bomId), enabled: !isNew });
  const [lines, setLines] = useState(null);
  const [saving, setSaving] = useState(false);
  const [header, setHeader] = useState(null);

  if (!isNew && !bom.data) return null;
  const data = bom.data;
  const curLines = lines ?? (data ? data.lines.map((l) => ({ itemId: l.itemId, label: `${l.itemCode} – ${l.itemName}`, qty: l.qty, unitId: l.unitId })) : [{}]);
  const set = (i, patch) => setLines(curLines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const unitOptions = (units.data ?? []).filter((u) => u.status === 'active').map((u) => ({ value: u.id, label: u.code }));

  const save = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setSaving(true);
    try {
      const body = {
        itemId: v.itemId,
        bomType: v.bomType,
        baseQty: v.baseQty,
        validFrom: v.valid?.[0]?.format('YYYY-MM-DD') ?? null,
        validTo: v.valid?.[1]?.format('YYYY-MM-DD') ?? null,
        isActive: v.isActive,
        note: v.note ?? '',
        lines: curLines.filter((l) => l.itemId).map((l) => ({ itemId: l.itemId, qty: l.qty, unitId: l.unitId })),
      };
      if (isNew) await catalogApi.bom.create(body);
      else await catalogApi.bom.update(bomId, body);
      message.success('Đã lưu định mức.');
      onSaved();
      onClose();
    } catch (err) {
      const fe = toFormErrors(err).filter((f) => !String(f.name[0]).startsWith('lines'));
      if (fe.length) form.setFields(fe);
      message.error(err.details?.[0]?.message ? `${err.message} ${err.details[0].message}` : err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open width={860} title={isNew ? 'Thêm định mức' : `Sửa định mức ${data.itemCode}`} okText="Lưu" cancelText="Hủy" confirmLoading={saving} onCancel={onClose} onOk={save}>
      <Form form={form} layout="vertical" requiredMark={false}
        initialValues={data ? { ...data, valid: data.validFrom || data.validTo ? [data.validFrom && dayjs(data.validFrom), data.validTo && dayjs(data.validTo)] : null } : { bomType: 'production', baseQty: 1, isActive: true }}>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="itemId" label="Thành phẩm / sản phẩm bộ" rules={[{ required: true, message: 'Chọn thành phẩm.' }]}>
              <ItemSelect initialLabel={data && `${data.itemCode} – ${data.itemName}`} onChange={(v, it) => { form.setFieldValue('itemId', v); setHeader(it); }} />
            </Form.Item>
          </Col>
          <Col span={6}><Form.Item name="bomType" label="Loại"><Select placeholder="Chọn loại định mức" options={toOptions(LABELS.bomType)} /></Form.Item></Col>
          <Col span={6}>
            <Form.Item name="baseQty" label={`Số lượng cơ sở${header?.baseUnitCode || data?.baseUnitCode ? ` (${header?.baseUnitCode ?? data?.baseUnitCode})` : ''}`} rules={[{ required: true, message: 'Nhập số lượng.' }]}>
              <InputNumber min={0} style={{ width: '100%' }} placeholder="VD: 1 hoặc 100" />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={10}><Form.Item name="valid" label="Hiệu lực từ – đến"><DatePicker.RangePicker allowEmpty={[true, true]} format="DD/MM/YYYY" placeholder={['Từ ngày (dd/mm/yyyy)', 'Đến ngày (dd/mm/yyyy)']} style={{ width: '100%' }} /></Form.Item></Col>
          <Col span={8}><Form.Item name="note" label="Ghi chú"><Input placeholder="Ghi chú phiên bản / tiêu chuẩn định mức" /></Form.Item></Col>
          <Col span={6}><Form.Item name="isActive" label=" " valuePropName="checked"><Checkbox title="Chọn đang hiệu lực">Đang hiệu lực</Checkbox></Form.Item></Col>
        </Row>
      </Form>
      <Table size="small" rowKey={(_, i) => i} pagination={false} dataSource={curLines}
        columns={[
          { title: 'Nguyên vật liệu / thành phần', key: 'i', render: (_, l, i) => <ItemSelect style={{ width: 360 }} value={l.itemId} initialLabel={l.label} onChange={(v, it) => set(i, { itemId: v, label: it && `${it.code} – ${it.name}`, unitId: l.unitId ?? it?.baseUnitId })} /> },
          { title: 'Số lượng', key: 'q', width: 140, render: (_, l, i) => <InputNumber min={0} placeholder="VD: 2,5" value={l.qty} onChange={(v) => set(i, { qty: v })} style={{ width: '100%' }} /> },
          { title: 'Đơn vị', key: 'u', width: 120, render: (_, l, i) => <Select placeholder="Chọn ĐVT" value={l.unitId} options={unitOptions} onChange={(v) => set(i, { unitId: v })} style={{ width: '100%' }} /> },
          { title: '', key: 'd', width: 50, render: (_, l, i) => <Button size="small" icon={<DeleteOutlined />} onClick={() => setLines(curLines.filter((_, j) => j !== i))} /> },
        ]} />
      <Button style={{ marginTop: 8 }} icon={<PlusOutlined />} onClick={() => setLines([...curLines, {}])}>Thêm dòng</Button>
    </Modal>
  );
}
