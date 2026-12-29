import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Drawer, Form, Input, InputNumber, Result, Select, Space, Table } from 'antd';
import { ArrowLeftOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { masterDirectory, masterDirectoryPermission as permission } from '../../../../shared/masterDirectory.js';
import { qs } from '../../api/admin.js';
import { listFetch } from '../../api/catalog.js';
import { apiFetch } from '../../api/client.js';
import { useCan } from '../../auth/usePermission.js';
import { StatusTag, useSave } from '../../components/catalog.jsx';

const statuses = [
  { value: 'active', label: 'Đang dùng' },
  { value: 'inactive', label: 'Ngừng theo dõi' },
];

export default function MasterDirectoryPage({ kind }) {
  const { can } = useCan();
  const back = <Link to="/directory"><ArrowLeftOutlined /> Danh mục</Link>;
  if (!Object.hasOwn(masterDirectory, kind)) return <Result status="404" title="Không tìm thấy danh mục" extra={back} />;
  if (!can(permission)) return <Result status="403" title="Bạn chưa có quyền xem danh mục này" extra={back} />;
  return <DirectoryRecords kind={kind} back={back} />;
}

function DirectoryRecords({ kind, back }) {
  const { can } = useCan();
  const queryClient = useQueryClient();
  const definition = masterDirectory[kind];
  const endpoint = `/master-directory/${kind}`;
  const [filters, setFilters] = useState({ page: 1, pageSize: 20 });
  const [editor, setEditor] = useState(null);
  const queryKey = ['master-directory', kind];
  const records = useQuery({ queryKey: [...queryKey, filters], queryFn: () => listFetch(endpoint + qs(filters)) });
  const filter = (patch) => setFilters((current) => ({ ...current, ...patch, page: 1 }));

  return <Card title={<Space wrap>{back}<span>/</span>{definition.label}</Space>}
    extra={can(permission, 'create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditor({ row: {} })}>Thêm</Button>}>
    <Space wrap style={{ marginBottom: 12 }}>
      <Input.Search allowClear placeholder="Tìm mã hoặc tên" maxLength={200} onSearch={(q) => filter({ q })} />
      <Select allowClear placeholder="Trạng thái" options={statuses} style={{ width: 160 }}
        onChange={(status) => filter({ status })} />
    </Space>
    {records.isError && <Alert showIcon type="error" message={records.error.message}
      action={<Button size="small" onClick={() => records.refetch()}>Thử lại</Button>} />}
    <Table rowKey="id" size="small" scroll={{ x: 'max-content' }} loading={records.isFetching} dataSource={records.data?.data}
      pagination={{ current: filters.page, pageSize: filters.pageSize, total: records.data?.total,
        showSizeChanger: true, onChange: (page, pageSize) => setFilters((current) => ({ ...current, page, pageSize })) }}
      columns={[
        { title: 'Mã', dataIndex: 'code' },
        { title: 'Tên', dataIndex: 'name' },
        ...definition.fields.map(({ key, label }) => ({ title: label, dataIndex: ['details', key] })),
        { title: 'Ghi chú', dataIndex: 'note' },
        { title: 'Trạng thái', dataIndex: 'status', render: (status) => <StatusTag status={status} /> },
        { title: 'Thao tác', key: 'actions', render: (_, row) => <Space wrap>
          {can(permission, 'update') && <Button size="small" icon={<EditOutlined />} onClick={() => setEditor({ row })}>Sửa</Button>}
          {can(permission, 'cancel') && <Button size="small" onClick={() => setEditor({ row, changeStatus: true })}>
            {row.status === 'active' ? 'Ngừng theo dõi' : 'Dùng lại'}
          </Button>}
        </Space> },
      ]} />
    {editor && <DirectoryRecordForm {...editor} definition={definition} endpoint={endpoint}
      onSaved={() => queryClient.invalidateQueries({ queryKey })} onClose={() => setEditor(null)} />}
  </Card>;
}

function DirectoryRecordForm({ row, changeStatus, definition, endpoint, onSaved, onClose }) {
  const [form] = Form.useForm();
  const [saving, run] = useSave(form, onSaved, onClose);
  const status = row.status === 'active' ? 'inactive' : 'active';
  const action = changeStatus ? (status === 'active' ? 'Dùng lại' : 'Ngừng theo dõi') : row.id ? 'Sửa' : 'Thêm';

  function save(values) {
    if (changeStatus) return apiFetch(`${endpoint}/${row.id}/status`, {
      method: 'PATCH', body: { version: row.version, status, reason: values.reason },
    });
    const details = Object.fromEntries(Object.entries(values.details ?? {}).filter(([, value]) => value != null && value !== ''));
    return apiFetch(row.id ? `${endpoint}/${row.id}` : endpoint, {
      method: row.id ? 'PUT' : 'POST', body: { ...values, details, version: row.version },
    });
  }

  return <Drawer open width={520} title={`${action} · ${definition.label}`} onClose={saving ? undefined : onClose}
    extra={<Button type="primary" loading={saving} onClick={() => run(save)}>{changeStatus ? 'Xác nhận' : 'Lưu'}</Button>}>
    <Form form={form} initialValues={row} layout="vertical">
      {changeStatus ? <Form.Item name="reason" label={`Lý do · ${row.code} – ${row.name}`}
        rules={[{ required: true, whitespace: true, message: 'Nhập lý do thay đổi trạng thái.' }]}>
        <Input.TextArea maxLength={500} placeholder="Nhập lý do thay đổi trạng thái" />
      </Form.Item> : <>
        <Form.Item name="code" label="Mã" rules={[{ required: true, whitespace: true, message: 'Nhập mã.' }]}>
          <Input maxLength={80} placeholder="Nhập mã" />
        </Form.Item>
        <Form.Item name="name" label="Tên" rules={[{ required: true, whitespace: true, message: 'Nhập tên.' }]}>
          <Input maxLength={200} placeholder="Nhập tên" />
        </Form.Item>
        {definition.fields.map(({ key, label, type, min, max }) => <Form.Item key={key} name={['details', key]} label={label}>
          {type === 'number'
            ? <InputNumber style={{ width: '100%' }} min={min} max={max} placeholder={label} />
            : <Input type={type} maxLength={200} placeholder={label} />}
        </Form.Item>)}
        <Form.Item name="note" label="Ghi chú"><Input.TextArea maxLength={500} placeholder="Nhập ghi chú nếu có" /></Form.Item>
      </>}
    </Form>
  </Drawer>;
}
