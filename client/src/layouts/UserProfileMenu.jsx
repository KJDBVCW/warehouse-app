import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Avatar,
  Button,
  Col,
  Collapse,
  Descriptions,
  Divider,
  Form,
  Input,
  Popover,
  Radio,
  Row,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  BankOutlined,
  GlobalOutlined,
  KeyOutlined,
  LogoutOutlined,
  MailOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  UserOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { useAuth } from '../auth/AuthContext.jsx';
import { authApi } from '../api/auth.js';
import { toFormErrors } from '../api/client.js';
import SettingsDrawer from '../components/SettingsDrawer.jsx';
import ChangePasswordDrawer from './ChangePasswordDrawer.jsx';

const ACTION_LABELS = {
  LOGIN: 'Đăng nhập',
  LOGIN_FAILED: 'Đăng nhập thất bại',
  LOGOUT: 'Đăng xuất',
  CHANGE_PASSWORD: 'Đổi mật khẩu',
  LOGOUT_ALL_SESSIONS: 'Đăng xuất các thiết bị khác',
  PROFILE_UPDATE: 'Cập nhật hồ sơ',
};

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Menu Avatar trên thanh Header:
 * - Hiển thị tên, email, tên công ty, vai trò
 * - Các chức năng: Đổi mật khẩu, Thiết lập tài khoản, Thiết lập bảo mật, Ngôn ngữ, Đăng xuất
 */
export default function UserProfileMenu() {
  const { user, setUser, logout } = useAuth();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState(null);
  const closePanel = () => setPanel(null);

  const [accountForm] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [langVal, setLangVal] = useState(user?.language || 'vi');

  useEffect(() => {
    setLangVal(user?.language || 'vi');
  }, [user?.language]);

  const securityQ = useQuery({
    queryKey: ['auth-security', user?.id],
    queryFn: authApi.securityInfo,
    enabled: panel === 'security',
  });

  const openPanel = (name) => {
    setOpen(false);
    if (name === 'account') {
      accountForm.setFieldsValue({
        fullName: user?.fullName || '',
        email: user?.email || '',
        phone: user?.phone || '',
      });
    }
    if (name === 'language') setLangVal(user?.language || 'vi');
    setPanel(name);
  };

  const onSaveAccount = async (values) => {
    setSaving(true);
    try {
      const updated = await authApi.updateProfile(values);
      setUser(updated);
      message.success('Đã cập nhật thông tin tài khoản.');
      closePanel();
    } catch (err) {
      const errors = toFormErrors(err);
      if (errors.length) accountForm.setFields(errors);
      else message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const onSaveLanguage = async () => {
    setSaving(true);
    try {
      const updated = await authApi.updateProfile({ language: langVal });
      setUser(updated);
      message.success(
        langVal === 'vi'
          ? 'Đã lưu ngôn ngữ Tiếng Việt.'
          : 'Đã lưu tùy chọn ngôn ngữ (giao diện hiện tại ưu tiên Tiếng Việt theo SRS).',
      );
      closePanel();
    } catch (err) {
      message.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const onLogoutAllOther = () => {
    modal.confirm({
      title: 'Đăng xuất khỏi tất cả các thiết bị khác?',
      content: 'Mọi phiên đăng nhập trên trình duyệt/máy tính khác sẽ bị vô hiệu hóa ngay lập tức. Phiên hiện tại vẫn được giữ.',
      okText: 'Xác nhận đăng xuất',
      okButtonProps: { danger: true },
      cancelText: 'Hủy',
      onOk: async () => {
        try {
          const updated = await authApi.logoutAll();
          setUser(updated);
          qc.invalidateQueries({ queryKey: ['auth-security'] });
          message.success('Đã vô hiệu hóa toàn bộ phiên đăng nhập trên các thiết bị khác.');
        } catch (err) {
          message.error(err.message);
        }
      },
    });
  };

  const onLogout = async () => {
    setOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  const menuItems = [
    {
      key: 'pw',
      icon: <KeyOutlined />,
      label: 'Đổi mật khẩu',
      onClick: () => openPanel('password'),
    },
    {
      key: 'account',
      icon: <SettingOutlined />,
      label: 'Thiết lập tài khoản',
      onClick: () => openPanel('account'),
    },
    {
      key: 'security',
      icon: <SafetyCertificateOutlined />,
      label: 'Thiết lập bảo mật',
      onClick: () => openPanel('security'),
    },
    {
      key: 'lang',
      icon: <GlobalOutlined />,
      label: 'Ngôn ngữ',
      extra: <Tag style={{ margin: 0 }}>{(user?.language || 'vi') === 'vi' ? 'Tiếng Việt' : 'English'}</Tag>,
      onClick: () => openPanel('language'),
    },
  ];

  const popoverContent = (
    <div className="profile-popover">
      <div className="profile-popover__header">
        <Avatar size={44} style={{ background: '#2a8c9c', fontWeight: 600, flexShrink: 0 }}>
          {initialsOf(user?.fullName)}
        </Avatar>
        <div style={{ minWidth: 0, flex: 1 }}>
          <Typography.Text strong style={{ fontSize: 14.5, display: 'block' }} ellipsis>
            {user?.fullName}
          </Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }} ellipsis>
            <MailOutlined /> {user?.email || `${user?.username}@company.local (chưa cập nhật)`}
          </Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }} ellipsis>
            <BankOutlined /> {user?.companyName || 'Doanh nghiệp sản xuất nhựa'}
          </Typography.Text>
          <Space size={4} wrap style={{ marginTop: 6 }}>
            {(user?.roles ?? []).map((r) => (
              <Tag key={r.code} color="cyan" style={{ margin: 0, fontSize: 11 }}>
                {r.name}
              </Tag>
            ))}
          </Space>
        </div>
      </div>

      <Divider style={{ margin: '10px 0' }} />

      <div className="profile-popover__list">
        {menuItems.map((item) => (
          <button key={item.key} type="button" className="profile-popover__item" onClick={item.onClick}>
            <span className="profile-popover__icon">{item.icon}</span>
            <span style={{ flex: 1, textAlign: 'left' }}>{item.label}</span>
            {item.extra}
          </button>
        ))}
      </div>

      <Divider style={{ margin: '8px 0' }} />

      <button type="button" className="profile-popover__item is-danger" onClick={onLogout}>
        <span className="profile-popover__icon">
          <LogoutOutlined />
        </span>
        <span style={{ flex: 1, textAlign: 'left' }}>Đăng xuất</span>
      </button>
    </div>
  );

  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        trigger="click"
        placement="bottomRight"
        arrow={false}
        content={popoverContent}
        overlayInnerStyle={{ padding: 12, borderRadius: 10 }}
      >
        <Space style={{ cursor: 'pointer', padding: '4px 8px', borderRadius: 8 }} className="profile-trigger">
          <Avatar size={32} style={{ background: '#2a8c9c', fontWeight: 600 }} icon={!user?.fullName ? <UserOutlined /> : null}>
            {user?.fullName ? initialsOf(user.fullName) : null}
          </Avatar>
          <div style={{ lineHeight: 1.25 }}>
            <Typography.Text strong style={{ display: 'block', fontSize: 13 }}>
              {user?.fullName}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ display: 'block', fontSize: 11.5 }}>
              {user?.roles?.map((r) => r.name).join(', ') || 'Chưa có vai trò'}
            </Typography.Text>
          </div>
        </Space>
      </Popover>

      <ChangePasswordDrawer open={panel === 'password'} onClose={closePanel} />

      <SettingsDrawer
        forceRender
        open={panel === 'account'}
        title="Thiết lập tài khoản"
        busy={saving}
        onClose={closePanel}
        onSave={() => accountForm.submit()}
      >
        <Form form={accountForm} layout="vertical" onFinish={onSaveAccount}>
          <Row gutter={16}>
            <Col xs={24} sm={12}>
              <Form.Item label="Tên đăng nhập">
                <Input aria-label="Tên đăng nhập" value={user?.username} readOnly />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item label="Đơn vị / Công ty">
                <Input aria-label="Đơn vị / Công ty" value={user?.companyName} readOnly />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="fullName" label="Họ và tên" rules={[{ required: true, whitespace: true, message: 'Nhập họ và tên.' }]}>
            <Input placeholder="VD: Nguyễn Văn An" />
          </Form.Item>
          <Form.Item
            name="email"
            label="Email"
            rules={[{ type: 'email', message: 'Email không đúng định dạng.' }]}
          >
            <Input placeholder="vd: kho@congty.vn" />
          </Form.Item>
          <Form.Item name="phone" label="Số điện thoại">
            <Input placeholder="vd: 0901 234 567" />
          </Form.Item>
        </Form>
      </SettingsDrawer>

      <SettingsDrawer
        open={panel === 'security'}
        title="Thiết lập bảo mật"
        closeLabel="Đóng"
        onClose={closePanel}
        width="min(820px, 100vw)"
        footerActions={<Button danger onClick={onLogoutAllOther}>Đăng xuất khỏi các thiết bị khác</Button>}
      >
        {securityQ.isError && <Alert type="error" showIcon style={{ marginBottom: 12 }}
          message="Không tải được thông tin bảo mật."
          action={<Button size="small" onClick={() => securityQ.refetch()}>Thử lại</Button>} />}
        <Collapse defaultActiveKey={['summary', 'events']} items={[
          { key: 'summary', label: 'Thông tin bảo mật', children: <Descriptions bordered size="small" column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }}>
            <Descriptions.Item label="Tài khoản">{user?.username}</Descriptions.Item>
            <Descriptions.Item label="Phiên bản bảo mật">v{securityQ.data?.sessionVersion ?? user?.sessionVersion ?? 1}</Descriptions.Item>
            <Descriptions.Item label="Đăng nhập gần nhất">
              {securityQ.data?.lastLoginAt ? dayjs(securityQ.data.lastLoginAt).format('DD/MM/YYYY HH:mm:ss') : '—'}
            </Descriptions.Item>
            <Descriptions.Item label="Đổi mật khẩu gần nhất">
              {securityQ.data?.passwordChangedAt ? dayjs(securityQ.data.passwordChangedAt).format('DD/MM/YYYY HH:mm') : 'Chưa ghi nhận'}
            </Descriptions.Item>
          </Descriptions> },
          { key: 'events', label: 'Nhật ký hoạt động bảo mật gần đây', children: <Table
            rowKey="id"
            size="small"
            loading={securityQ.isFetching}
            pagination={{ pageSize: 6, hideOnSinglePage: true }}
            scroll={{ x: 500 }}
            locale={{ emptyText: securityQ.isError ? 'Chưa tải được nhật ký.' : 'Chưa có hoạt động bảo mật.' }}
            dataSource={securityQ.data?.recentEvents ?? []}
            columns={[
              {
                title: 'Thời điểm',
                dataIndex: 'createdAt',
                width: 165,
                render: (v) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm:ss') : '—'),
              },
              {
                title: 'Hoạt động',
                dataIndex: 'action',
                render: (a) => (
                  <Tag color={a === 'LOGIN_FAILED' ? 'red' : a === 'LOGOUT_ALL_SESSIONS' ? 'orange' : 'blue'}>
                    {ACTION_LABELS[a] ?? a}
                  </Tag>
                ),
              },
              { title: 'Địa chỉ IP', dataIndex: 'ip', width: 130, render: (v) => v || '—' },
            ]}
          /> },
        ]} />
      </SettingsDrawer>

      <SettingsDrawer
        open={panel === 'language'}
        title="Ngôn ngữ hiển thị"
        saveLabel="Lưu ngôn ngữ"
        busy={saving}
        onClose={closePanel}
        onSave={onSaveLanguage}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Radio.Group value={langVal} onChange={(e) => setLangVal(e.target.value)} style={{ width: '100%' }}>
            <Space direction="vertical" style={{ width: '100%' }}>
              <Radio value="vi">
                <b>Tiếng Việt</b> (Ngôn ngữ chuẩn hệ thống)
              </Radio>
              <Radio value="en">
                <b>English</b> (Lưu tùy chọn cá nhân – giao diện chứng từ theo mẫu tiếng Việt)
              </Radio>
            </Space>
          </Radio.Group>
          <Alert
            type="info"
            showIcon
            message="Hệ thống chứng từ kho (01-VT, 02-VT, S12-DN) áp dụng chuẩn Tiếng Việt theo quy định doanh nghiệp."
          />
        </Space>
      </SettingsDrawer>
    </>
  );
}
