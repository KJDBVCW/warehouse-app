import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Form, Input, Modal, Select, Space, Table, Tag } from 'antd';
import { EditOutlined, KeyOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { adminApi } from '../../api/admin.js';
import { toFormErrors } from '../../api/client.js';
import { useCan } from '../../auth/usePermission.js';
import { catalogApi } from '../../api/catalog.js';

const STATUS = {
  active: <Tag color="green">Hoạt động</Tag>,
  locked: <Tag color="red">Đã khóa</Tag>,
};

const usernameFromName = (name) => name.trim().replace(/\p{Zs}+/gu, ' ')
  .normalize('NFD').replace(/\p{M}+/gu, '').replace(/Đ/g, 'D').replace(/đ/g, 'd');

export default function UsersTab() {
  const { can } = useCan();
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({ q: '', status: undefined, roleCode: undefined, page: 1, pageSize: 20 });
  const [editing, setEditing] = useState(null); // null | {} (tạo mới) | user
  const [resetting, setResetting] = useState(null);

  const users = useQuery({ queryKey: ['users', filters], queryFn: () => adminApi.listUsers(filters) });
  const roles = useQuery({ queryKey: ['roles'], queryFn: adminApi.listRoles });
  const roleOptions = (roles.data ?? []).map((r) => ({ value: r.code, label: r.name }));

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['users'] });
    queryClient.invalidateQueries({ queryKey: ['roles'] });
  };

  const columns = [
    { title: 'Tên đăng nhập', dataIndex: 'username', width: 220 },
    { title: 'Họ tên', dataIndex: 'fullName' },
    {
      title: 'Vai trò',
      dataIndex: 'roles',
      render: (rs) => (rs.length ? rs.map((r) => <Tag key={r.code}>{r.name}</Tag>) : <Tag>Chưa có vai trò</Tag>),
    },
    { title: 'Trạng thái', dataIndex: 'status', width: 120, render: (s) => STATUS[s] },
    { title: 'Ngày tạo', dataIndex: 'createdAt', width: 120, render: (v) => dayjs(v).format('DD/MM/YYYY') },
    {
      title: '',
      key: 'actions',
      width: 200,
      render: (_, u) =>
        can('SYS_USER', 'update') && (
          <Space>
            <Button size="small" icon={<EditOutlined />} onClick={() => setEditing(u)}>
              Sửa
            </Button>
            <Button size="small" icon={<KeyOutlined />} onClick={() => setResetting(u)}>
              Đặt lại mật khẩu
            </Button>
          </Space>
        ),
    },
  ];

  return (
    <Card
      title="Người dùng"
      extra={
        can('SYS_USER', 'create') && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>
            Thêm người dùng
          </Button>
        )
      }
    >
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search
          allowClear
          placeholder="Tìm tên đăng nhập, họ tên"
          style={{ width: 260 }}
          onSearch={(q) => setFilters((f) => ({ ...f, q, page: 1 }))}
        />
        <Select
          allowClear
          placeholder="Vai trò"
          style={{ width: 220 }}
          options={roleOptions}
          onChange={(roleCode) => setFilters((f) => ({ ...f, roleCode, page: 1 }))}
        />
        <Select
          allowClear
          placeholder="Trạng thái"
          style={{ width: 150 }}
          options={[
            { value: 'active', label: 'Hoạt động' },
            { value: 'locked', label: 'Đã khóa' },
          ]}
          onChange={(status) => setFilters((f) => ({ ...f, status, page: 1 }))}
        />
      </Space>
      <Table
        rowKey="id"
        size="small"
        loading={users.isLoading}
        columns={columns}
        dataSource={users.data?.data ?? []}
        pagination={{
          current: filters.page,
          pageSize: filters.pageSize,
          total: users.data?.total ?? 0,
          showTotal: (t) => `${t} người dùng`,
          onChange: (page, pageSize) => setFilters((f) => ({ ...f, page, pageSize })),
        }}
      />
      {editing && (
        <UserFormModal user={editing} roleOptions={roleOptions} onClose={() => setEditing(null)} onSaved={refresh} />
      )}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
    </Card>
  );
}

function UserFormModal({ user, roleOptions, onClose, onSaved }) {
  const isNew = !user.id;
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [useFullName, setUseFullName] = useState(isNew);
  const { message } = App.useApp();

  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => catalogApi.warehouses() });
  const assigned = useQuery({ queryKey: ['user-warehouses', user.id], queryFn: () => catalogApi.userWarehouses(user.id), enabled: !isNew });
  useEffect(() => {
    if (assigned.data) form.setFieldValue('warehouseIds', assigned.data);
  }, [assigned.data, form]);

  const submit = async () => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setSaving(true);
    try {
      const saved = isNew
        ? await adminApi.createUser({ ...v, roleCodes: v.roleCodes ?? [] })
        : await adminApi.updateUser(user.id, {
          fullName: v.fullName,
          roleCodes: v.roleCodes ?? [],
          status: v.status,
          ...(v.username !== user.username ? { username: v.username } : {}),
        });
      await catalogApi.setUserWarehouses(saved.id, v.warehouseIds ?? []);
      message.success(isNew ? 'Đã thêm người dùng.' : 'Đã lưu người dùng.');
      onSaved();
      onClose();
    } catch (err) {
      const fe = toFormErrors(err);
      if (fe.length) form.setFields(fe);
      else message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={isNew ? 'Thêm người dùng' : `Sửa người dùng: ${user.username}`}
      okText="Lưu"
      cancelText="Hủy"
      onOk={submit}
      onCancel={onClose}
      confirmLoading={saving}
      width={560}
    >
      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{
          username: user.username,
          fullName: user.fullName,
          roleCodes: user.roles?.map((r) => r.code) ?? [],
          status: user.status ?? 'active',
        }}
      >
        <Form.Item name="fullName" label="Họ tên" rules={[{ required: true, message: 'Nhập họ tên.' }]}>
          <Input placeholder="Ví dụ: Nguyễn Văn An" onChange={(event) => {
            if (useFullName) form.setFieldValue('username', usernameFromName(event.target.value));
          }} />
        </Form.Item>
        <Form.Item name="username" label="Tên đăng nhập"
          extra={user.username !== 'admin' && <Button size="small" type="link" style={{ paddingInline: 0 }}
            onClick={() => {
              setUseFullName(true);
              form.setFieldValue('username', usernameFromName(form.getFieldValue('fullName') ?? ''));
            }}>Dùng họ tên không dấu</Button>}
          rules={[
            { required: true, whitespace: true, message: 'Nhập tên đăng nhập.' },
            { max: 50, message: 'Tên đăng nhập tối đa 50 ký tự.' },
          ]}>
          <Input disabled={user.username === 'admin'} autoComplete="off" maxLength={50} placeholder="Ví dụ: Nguyen Van An"
            onChange={() => setUseFullName(false)} />
        </Form.Item>
        {isNew && (
          <Form.Item name="password" label="Mật khẩu ban đầu" rules={[{ required: true, message: 'Nhập mật khẩu.' }]}>
            <Input.Password autoComplete="new-password" placeholder="Nhập mật khẩu ban đầu cho tài khoản" />
          </Form.Item>
        )}
        <Form.Item name="roleCodes" label="Vai trò" extra="Một người có thể giữ nhiều vai trò. Để trống thì người dùng không có quyền gì.">
          <Select mode="multiple" options={roleOptions} placeholder="Chọn một hoặc nhiều vai trò" />
        </Form.Item>
        <Form.Item name="warehouseIds" label="Kho được thao tác" extra="Quản trị hệ thống luôn thao tác được mọi kho. Người dùng khác chỉ lập, duyệt chứng từ ở các kho được chọn.">
          <Select mode="multiple" allowClear optionFilterProp="label" placeholder="Chọn các kho được phân quyền"
            options={(warehouses.data ?? []).filter((w) => w.status === 'active').map((w) => ({ value: w.id, label: `${w.code} – ${w.name}` }))} />
        </Form.Item>
        <Form.Item name="status" label="Trạng thái">
          <Select
            placeholder="Chọn trạng thái tài khoản"
            options={[
              { value: 'active', label: 'Hoạt động' },
              { value: 'locked', label: 'Khóa (không đăng nhập được)' },
            ]}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const { message } = App.useApp();

  const submit = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const { newPassword } = values;
    setSaving(true);
    try {
      await adminApi.resetPassword(user.id, newPassword);
      message.success(`Đã đặt lại mật khẩu cho ${user.username}.`);
      onClose();
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open title={`Đặt lại mật khẩu: ${user.username}`} okText="Lưu" cancelText="Hủy" onOk={submit} onCancel={onClose} confirmLoading={saving}>
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="newPassword" label="Mật khẩu mới" rules={[{ required: true, message: 'Nhập mật khẩu mới.' }]}>
          <Input.Password autoComplete="new-password" placeholder="Nhập mật khẩu mới để đặt lại" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
