import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, Form, Input, Modal, Space, Table } from 'antd';
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import { StatusTag, useSave, useStatusToggle, useUnits } from '../../components/catalog.jsx';

export default function UnitsTab() {
  const { can } = useCan();
  const queryClient = useQueryClient();
  const units = useUnits();
  const [editing, setEditing] = useState(null);
  const [q, setQ] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['units'] });
  const toggle = useStatusToggle(refresh);
  const rows = (units.data ?? []).filter((u) => !q || `${u.code} ${u.name}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <Card
      title="Đơn vị tính"
      extra={can('CAT_UNIT', 'create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>Thêm đơn vị</Button>}
      style={{ maxWidth: 820 }}
    >
      <Input.Search allowClear placeholder="Tìm mã, tên" style={{ width: 240, marginBottom: 12 }} onSearch={setQ} />
      <Table rowKey="id" size="small" loading={units.isLoading} dataSource={rows} pagination={{ pageSize: 20 }}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 140 },
          { title: 'Tên', dataIndex: 'name' },
          { title: 'Trạng thái', dataIndex: 'status', width: 140, render: (s) => <StatusTag status={s} /> },
          {
            title: '', key: 'a', width: 200,
            render: (_, u) => (
              <Space>
                {can('CAT_UNIT', 'update') && <Button size="small" icon={<EditOutlined />} onClick={() => setEditing(u)}>Sửa</Button>}
                {can('CAT_UNIT', 'cancel') && <Button size="small" onClick={() => toggle(catalogApi.unit, u, `đơn vị ${u.code}`)}>{u.status === 'active' ? 'Ngừng' : 'Dùng lại'}</Button>}
              </Space>
            ),
          },
        ]} />
      {editing && <UnitModal unit={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </Card>
  );
}

function UnitModal({ unit, onClose, onSaved }) {
  const [form] = Form.useForm();
  const isNew = !unit.id;
  const [saving, run] = useSave(form, onSaved, onClose);
  return (
    <Modal open title={isNew ? 'Thêm đơn vị tính' : `Sửa đơn vị ${unit.code}`} okText="Lưu" cancelText="Hủy" confirmLoading={saving} onCancel={onClose}
      onOk={() => run((v) => (isNew ? catalogApi.unit.create(v) : catalogApi.unit.update(unit.id, v)))}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={unit}>
        <Form.Item name="code" label="Mã" rules={[{ required: true, message: 'Nhập mã.' }]}><Input placeholder="VD: KG, BAO, CAI" /></Form.Item>
        <Form.Item name="name" label="Tên" rules={[{ required: true, message: 'Nhập tên.' }]}><Input placeholder="VD: Kilogam" /></Form.Item>
      </Form>
    </Modal>
  );
}
