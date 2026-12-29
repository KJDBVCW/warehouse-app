import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Checkbox, Col, Form, Input, Modal, Row, Select, Space, Table, Tag } from 'antd';
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { catalogApi } from '../../api/catalog.js';
import { useCan } from '../../auth/usePermission.js';
import { StatusTag, useSave, useStatusToggle } from '../../components/catalog.jsx';

export default function PartnersTab() {
  const [params] = useSearchParams();
  const requestedRole = params.get('role');
  const initialRole = ['customer', 'supplier'].includes(requestedRole) ? requestedRole : undefined;
  return <PartnerList key={initialRole ?? 'all'} initialRole={initialRole} />;
}

function PartnerList({ initialRole }) {
  const { can } = useCan();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({ page: 1, pageSize: 20, role: initialRole });
  const partners = useQuery({ queryKey: ['partners', filters], queryFn: () => catalogApi.partners(filters) });
  const [editing, setEditing] = useState(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['partners'] });
  const toggle = useStatusToggle(refresh);
  const setFilter = (p) => setFilters((f) => ({ ...f, ...p, page: 1 }));

  return (
    <Card title={filters.role === 'customer' ? 'Khách hàng' : filters.role === 'supplier' ? 'Nhà cung cấp' : 'Khách hàng, nhà cung cấp'}
      extra={can('CAT_PARTNER', 'create') && <Button type="primary" icon={<PlusOutlined />}
        onClick={() => setEditing({ isCustomer: filters.role === 'customer', isSupplier: filters.role === 'supplier' })}>Thêm đối tác</Button>}>
      <Space wrap style={{ marginBottom: 12 }}>
        <Input.Search allowClear placeholder="Tìm mã, tên" style={{ width: 240 }} onSearch={(q) => setFilter({ q })} />
        <Select allowClear placeholder="Vai trò" style={{ width: 170 }} value={filters.role}
          options={[{ value: 'customer', label: 'Khách hàng' }, { value: 'supplier', label: 'Nhà cung cấp' }]} onChange={(role) => setFilter({ role })} />
      </Space>
      <Table rowKey="id" size="small" loading={partners.isLoading} dataSource={partners.data?.data ?? []}
        pagination={{ current: filters.page, pageSize: filters.pageSize, total: partners.data?.total ?? 0, onChange: (page, pageSize) => setFilters((f) => ({ ...f, page, pageSize })) }}
        columns={[
          { title: 'Mã', dataIndex: 'code', width: 120 },
          { title: 'Tên', dataIndex: 'name' },
          { title: 'Vai trò', key: 'r', width: 200, render: (_, p) => <>{p.isCustomer && <Tag color="blue">Khách hàng</Tag>}{p.isSupplier && <Tag color="green">Nhà cung cấp</Tag>}</> },
          { title: 'Mã số thuế', dataIndex: 'taxCode', width: 130 },
          { title: 'Điện thoại', dataIndex: 'phone', width: 130 },
          { title: 'Trạng thái', dataIndex: 'status', width: 130, render: (s) => <StatusTag status={s} /> },
          {
            title: '', key: 'a', width: 170,
            render: (_, p) => (
              <Space>
                {can('CAT_PARTNER', 'update') && <Button size="small" icon={<EditOutlined />} onClick={() => setEditing(p)}>Sửa</Button>}
                {can('CAT_PARTNER', 'cancel') && <Button size="small" onClick={() => toggle(catalogApi.partner, p, `đối tác ${p.code}`)}>{p.status === 'active' ? 'Ngừng' : 'Dùng lại'}</Button>}
              </Space>
            ),
          },
        ]} />
      {editing && <PartnerModal partner={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </Card>
  );
}

function PartnerModal({ partner, onClose, onSaved }) {
  const [form] = Form.useForm();
  const isNew = !partner.id;
  const [saving, run] = useSave(form, onSaved, onClose);
  return (
    <Modal open width={620} title={isNew ? 'Thêm đối tác' : `Sửa đối tác ${partner.code}`} okText="Lưu" cancelText="Hủy" confirmLoading={saving} onCancel={onClose}
      onOk={() => run((v) => (isNew ? catalogApi.partner.create(v) : catalogApi.partner.update(partner.id, v)))}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ isCustomer: false, isSupplier: false, taxCode: '', address: '', phone: '', ...partner }}>
        <Row gutter={12}>
          <Col span={8}><Form.Item name="code" label="Mã" rules={[{ required: true, message: 'Nhập mã.' }]}><Input placeholder="VD: NCC-01, KH-01" /></Form.Item></Col>
          <Col span={16}><Form.Item name="name" label="Tên" rules={[{ required: true, message: 'Nhập tên.' }]}><Input placeholder="VD: Công ty TNHH Nhựa Bình Minh" /></Form.Item></Col>
        </Row>
        <Space size="large">
          <Form.Item name="isCustomer" valuePropName="checked"><Checkbox title="Chọn khách hàng">Khách hàng</Checkbox></Form.Item>
          <Form.Item name="isSupplier" valuePropName="checked"><Checkbox title="Chọn nhà cung cấp">Nhà cung cấp</Checkbox></Form.Item>
        </Space>
        <Row gutter={12}>
          <Col span={12}><Form.Item name="taxCode" label="Mã số thuế"><Input placeholder="VD: 0301234567" /></Form.Item></Col>
          <Col span={12}><Form.Item name="phone" label="Điện thoại"><Input placeholder="VD: 0901 234 567" /></Form.Item></Col>
        </Row>
        <Form.Item name="address" label="Địa chỉ"><Input placeholder="VD: Số 12 Đường KCN, Quận Tân Phú, TP.HCM" /></Form.Item>
      </Form>
    </Modal>
  );
}
